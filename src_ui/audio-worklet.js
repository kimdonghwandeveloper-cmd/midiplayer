import './polyfill.js';
import init, { CorePlayer } from '../pkg/midiplayer.js';

class MidiProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.player = null;
    this.wasmMemory = null;
    
    this.port.onmessage = async (e) => {
      const { type, payload } = e.data;
      if (type === 'INIT') {
        try {
          // Initialize Wasm using the bytes passed from Main Thread
          // We use the object format { module_or_path: ... } to avoid deprecation warnings
          const wasmModule = await init({ module_or_path: payload.wasmBytes });
          this.wasmMemory = wasmModule.memory;
          this.sampleRate = payload.sampleRate;
          this.timeView = new Float32Array(payload.timeBuffer);
          this.port.postMessage({ type: 'READY' });
        } catch (err) {
          console.error("Wasm Init Error:", err);
        }
      } else if (type === 'LOAD_SF2') {
        try {
          const sf2Data = new Uint8Array(payload.sf2Buffer);
          this.player = new CorePlayer(this.sampleRate, sf2Data);
          this.port.postMessage({ type: 'SF2_LOADED' });
        } catch (err) {
          console.error("SoundFont Load Error in Wasm:", err);
          this.port.postMessage({
            type: 'ERROR',
            payload: "Failed to load SoundFont file: " + err
          });
        }
      } else if (type === 'LOAD_MIDI') {
        if (this.player) {
          try {
            const midiData = new Uint8Array(payload.midiBuffer);
            this.player.load_midi(midiData);
            
            const notes = this.player.get_note_events();
            this.isPaused = true; // Start paused
            
            this.port.postMessage({ 
              type: 'MIDI_LOADED',
              payload: { notes }
            });
          } catch (err) {
            console.error("MIDI Load Error in Wasm:", err);
            this.port.postMessage({ 
              type: 'ERROR',
              payload: "Failed to parse MIDI file: " + err
            });
          }
        } else {
          this.port.postMessage({ 
            type: 'ERROR',
            payload: "Please load a SoundFont (.sf2) file first!"
          });
        }
      } else if (type === 'PLAY') {
        this.isPaused = false;
      } else if (type === 'PAUSE') {
        this.isPaused = true;
      }
    };
  }

  process(inputs, outputs, parameters) {
    if (!this.player || !this.player.is_playing() || this.isPaused) {
      return true; // Output silence (buffer is initialized to 0)
    }
    
    const output = outputs[0];
    const size = output[0].length;
    
    // Generate audio samples in Wasm memory
    this.player.render_audio(size);
    
    if (this.timeView) {
      this.timeView[0] = this.player.get_current_time();
    }
    
    // Read pointers
    const leftPtr = this.player.left_buffer_ptr();
    const rightPtr = this.player.right_buffer_ptr();
    
    // Shared Wasm memory view
    const wasmF32 = new Float32Array(this.wasmMemory.buffer);
    
    const leftIdx = leftPtr / 4;
    const rightIdx = rightPtr / 4;
    
    output[0].set(wasmF32.subarray(leftIdx, leftIdx + size));
    
    if (output.length > 1) {
      output[1].set(wasmF32.subarray(rightIdx, rightIdx + size));
    }
    
    return true;
  }
}

registerProcessor('midi-processor', MidiProcessor);
