use rustysynth::{SoundFont, Synthesizer, SynthesizerSettings, MidiFile, MidiFileSequencer};
use midly::{Smf, TrackEventKind, MetaMessage, Timing};
use std::sync::Arc;
use std::io::Cursor;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct CorePlayer {
    sequencer: MidiFileSequencer,
    left_buffer: Vec<f32>,
    right_buffer: Vec<f32>,
    sample_rate: i32,
    current_sample: u64,
    current_time_sec: f32,
    flat_notes: Vec<f32>, // [key, channel, start_time, end_time, ...]
}

#[wasm_bindgen]
impl CorePlayer {
    #[wasm_bindgen(constructor)]
    pub fn new(sample_rate: i32, sf2_data: &[u8]) -> Result<CorePlayer, JsValue> {
        console_error_panic_hook::set_once();
        
        let mut sf2_cursor = Cursor::new(sf2_data);
        let sound_font = Arc::new(SoundFont::new(&mut sf2_cursor)
            .map_err(|e| JsValue::from_str(&format!("Failed to load SoundFont: {:?}", e)))?);
            
        let settings = SynthesizerSettings::new(sample_rate);
        let synthesizer = Synthesizer::new(&sound_font, &settings)
            .map_err(|e| JsValue::from_str(&format!("Failed to create synthesizer: {:?}", e)))?;
            
        let sequencer = MidiFileSequencer::new(synthesizer);
        
        Ok(CorePlayer {
            sequencer,
            left_buffer: Vec::new(),
            right_buffer: Vec::new(),
            sample_rate,
            current_sample: 0,
            current_time_sec: 0.0,
            flat_notes: Vec::new(),
        })
    }
    
    pub fn load_midi(&mut self, midi_data: &[u8]) -> Result<(), JsValue> {
        // 1. Load into rustysynth for audio
        let mut midi_cursor = Cursor::new(midi_data);
        let midi_file = Arc::new(MidiFile::new(&mut midi_cursor)
            .map_err(|e| JsValue::from_str(&format!("Failed to load MIDI for synthesis: {:?}", e)))?);
            
        self.sequencer.play(&midi_file, false);
        self.current_sample = 0;
        self.current_time_sec = 0.0;
        
        // 2. Parse with midly for visualization notes
        self.parse_midi_for_visuals(midi_data)?;
        
        Ok(())
    }
    
    fn parse_midi_for_visuals(&mut self, midi_data: &[u8]) -> Result<(), JsValue> {
        let smf = Smf::parse(midi_data).map_err(|_| JsValue::from_str("Failed to parse MIDI with midly"))?;
        
        let ticks_per_quarter = match smf.header.timing {
            Timing::Metrical(tpq) => tpq.as_int() as u64,
            Timing::Timecode(_, _) => 480, // fallback
        };
        
        // Build tempo map
        let mut tempo_events = Vec::new();
        for track in &smf.tracks {
            let mut abs_tick = 0;
            for ev in track {
                abs_tick += ev.delta.as_int() as u64;
                if let TrackEventKind::Meta(MetaMessage::Tempo(t)) = ev.kind {
                    tempo_events.push((abs_tick, t.as_int()));
                }
            }
        }
        tempo_events.sort_by_key(|e| e.0);
        
        let mut time_map = Vec::new(); // (tick, time_sec, us_per_quarter)
        let mut current_time = 0.0f64;
        let mut current_tick = 0u64;
        let mut current_tempo = 500_000u32; // Default 120 BPM
        time_map.push((0, 0.0, current_tempo));
        
        for te in tempo_events {
            if te.0 > current_tick {
                let delta_ticks = te.0 - current_tick;
                let delta_time = (delta_ticks as f64 * current_tempo as f64) / (ticks_per_quarter as f64 * 1_000_000.0);
                current_time += delta_time;
                current_tick = te.0;
            }
            current_tempo = te.1;
            time_map.push((current_tick, current_time, current_tempo));
        }
        
        let tick_to_time = |tick: u64| -> f32 {
            let mut last_tm = &time_map[0];
            for tm in &time_map {
                if tm.0 > tick { break; }
                last_tm = tm;
            }
            let delta_ticks = tick - last_tm.0;
            let delta_time = (delta_ticks as f64 * last_tm.2 as f64) / (ticks_per_quarter as f64 * 1_000_000.0);
            (last_tm.1 + delta_time) as f32
        };
        
        // Extract notes
        let mut active_notes: std::collections::HashMap<(u8, u8), f32> = std::collections::HashMap::new();
        self.flat_notes.clear();
        
        for track in &smf.tracks {
            let mut abs_tick = 0;
            for ev in track {
                abs_tick += ev.delta.as_int() as u64;
                let time_sec = tick_to_time(abs_tick);
                
                match ev.kind {
                    TrackEventKind::Midi { channel, message: midly::MidiMessage::NoteOn { key, vel } } => {
                        let ch = channel.as_int();
                        let k = key.as_int();
                        let v = vel.as_int();
                        if v > 0 {
                            active_notes.insert((ch, k), time_sec);
                        } else {
                            if let Some(start_time) = active_notes.remove(&(ch, k)) {
                                self.flat_notes.push(k as f32);
                                self.flat_notes.push(ch as f32);
                                self.flat_notes.push(start_time);
                                self.flat_notes.push(time_sec);
                            }
                        }
                    },
                    TrackEventKind::Midi { channel, message: midly::MidiMessage::NoteOff { key, .. } } => {
                        let ch = channel.as_int();
                        let k = key.as_int();
                        if let Some(start_time) = active_notes.remove(&(ch, k)) {
                            self.flat_notes.push(k as f32);
                            self.flat_notes.push(ch as f32);
                            self.flat_notes.push(start_time);
                            self.flat_notes.push(time_sec);
                        }
                    },
                    _ => {}
                }
            }
        }
        
        Ok(())
    }
    
    pub fn render_audio(&mut self, size: usize) {
        if self.left_buffer.len() < size {
            self.left_buffer.resize(size, 0.0);
            self.right_buffer.resize(size, 0.0);
        }
        self.sequencer.render(&mut self.left_buffer[..size], &mut self.right_buffer[..size]);
        
        self.current_sample += size as u64;
        self.current_time_sec = self.current_sample as f32 / self.sample_rate as f32;
    }
    
    pub fn left_buffer_ptr(&self) -> *const f32 {
        self.left_buffer.as_ptr()
    }
    
    pub fn right_buffer_ptr(&self) -> *const f32 {
        self.right_buffer.as_ptr()
    }
    
    pub fn get_current_time(&self) -> f32 {
        self.current_time_sec
    }
    
    pub fn get_note_events(&self) -> Vec<f32> {
        self.flat_notes.clone()
    }
    
    pub fn is_playing(&self) -> bool {
        !self.sequencer.end_of_sequence()
    }
}
