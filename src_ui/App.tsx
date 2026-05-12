import React, { useState, useRef } from 'react';
import wasmUrl from '../pkg/midiplayer_bg.wasm?url';
import Visualizer, { NoteEvent } from './Visualizer';
import { Play, Pause, FolderOpen, Music } from 'lucide-react';

const DEFAULT_SOUNDFONT_URL = 'https://raw.githubusercontent.com/marl/massage/master/massage/resources/sf2/ChoriumRevA.sf2';

export default function App() {
  const [status, setStatus] = useState('Click or Drop .mid files here.');
  const [notes, setNotes] = useState<NoteEvent[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSong, setCurrentSong] = useState('');
  
  const audioCtxRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const timeViewRef = useRef<Float32Array | null>(null);
  const initAudioPromiseRef = useRef<Promise<AudioWorkletNode> | null>(null);
  const hasSoundFontRef = useRef(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const initAudio = async () => {
    if (workletNodeRef.current) {
      return workletNodeRef.current;
    }

    if (initAudioPromiseRef.current) {
      return initAudioPromiseRef.current;
    }

    initAudioPromiseRef.current = (async () => {
      try {
        setStatus('Initializing audio...');

        const timeBuffer = new SharedArrayBuffer(4);
        timeViewRef.current = new Float32Array(timeBuffer);

        const ctx = new window.AudioContext();
        audioCtxRef.current = ctx;
        
        await ctx.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url));
        
        const node = new AudioWorkletNode(ctx, 'midi-processor', {
          outputChannelCount: [2]
        });

        // Create a simple Reverb effect using a ConvolverNode
        const createReverb = async () => {
          const duration = 2.0;
          const decay = 2.0;
          const sampleRate = ctx.sampleRate;
          const length = sampleRate * duration;
          const impulse = ctx.createBuffer(2, length, sampleRate);
          const leftImpulse = impulse.getChannelData(0);
          const rightImpulse = impulse.getChannelData(1);

          for (let i = 0; i < length; i++) {
            const n = i / length;
            const envelope = Math.pow(1 - n, decay);
            leftImpulse[i] = (Math.random() * 2 - 1) * envelope;
            rightImpulse[i] = (Math.random() * 2 - 1) * envelope;
          }

          const convolver = ctx.createConvolver();
          convolver.buffer = impulse;
          return convolver;
        };

        const reverb = await createReverb();
        const dryGain = ctx.createGain();
        const wetGain = ctx.createGain();

        dryGain.gain.value = 0.8;
        wetGain.gain.value = 0.3;

        node.connect(dryGain);
        node.connect(reverb);
        reverb.connect(wetGain);

        dryGain.connect(ctx.destination);
        wetGain.connect(ctx.destination);
        
        workletNodeRef.current = node;

        let resolveReady: (() => void) | null = null;
        const readyPromise = new Promise<void>((resolve) => {
          resolveReady = resolve;
        });
        let resolveDefaultSoundFont: (() => void) | null = null;

        node.port.onmessage = (e) => {
          const { type, payload } = e.data;
          if (type === 'READY') {
            setStatus('Ready. Click or Drop .sf2 and .mid files here.');
            resolveReady?.();
            resolveReady = null;
          } else if (type === 'SF2_LOADED') {
            hasSoundFontRef.current = true;
            setStatus('SoundFont loaded. Click or Drop .mid to play.');
            resolveDefaultSoundFont?.();
            resolveDefaultSoundFont = null;
          } else if (type === 'MIDI_LOADED') {
            setStatus(''); // Clear status to show visualization clearly
            setIsPlaying(false); // Start paused as requested
            
            const rawNotes = payload.notes as Float32Array;
            const numNotes = rawNotes.length / 4;
            const parsedNotes: NoteEvent[] = new Array(numNotes);
            
            for(let i=0; i<numNotes; i++) {
              parsedNotes[i] = {
                key: rawNotes[i*4],
                channel: rawNotes[i*4 + 1],
                start: rawNotes[i*4 + 2],
                end: rawNotes[i*4 + 3],
              };
            }
            
            parsedNotes.sort((a, b) => a.start - b.start);
            setNotes(parsedNotes);
          } else if (type === 'ERROR') {
            setStatus('Error: ' + payload);
            console.error(payload);
            resolveDefaultSoundFont?.();
            resolveDefaultSoundFont = null;
          }
        };

        // Fetch Wasm binary in Main Thread since AudioWorklet lacks fetch()
        const response = await fetch(wasmUrl);
        const wasmBytes = await response.arrayBuffer();

        node.port.postMessage({
          type: 'INIT',
          payload: { wasmBytes, sampleRate: ctx.sampleRate, timeBuffer }
        });

        await readyPromise;

        // Auto-load default SoundFont
        try {
          setStatus('Downloading high-quality SoundFont (28MB)...');
          const sf2Response = await fetch(DEFAULT_SOUNDFONT_URL);
          if (!sf2Response.ok) {
            throw new Error(`Default SoundFont not found: ${sf2Response.status}`);
          }

          const sf2Buffer = await sf2Response.arrayBuffer();
          const soundFontLoadedPromise = new Promise<void>((resolve) => {
            resolveDefaultSoundFont = resolve;
          });
          node.port.postMessage({
            type: 'LOAD_SF2',
            payload: { sf2Buffer }
          }, [sf2Buffer]);
          await soundFontLoadedPromise;
        } catch (err) {
          console.warn("Failed to load default soundfont", err);
          setStatus('Ready. Click or Drop .sf2 and .mid files here.');
        }

        return node;

      } catch (e) {
        console.error(e);
        setStatus('Error initializing audio context.');
        initAudioPromiseRef.current = null;
        throw e;
      }
    })();

    return initAudioPromiseRef.current;
  };

  const processFiles = async (files: FileList | null | undefined) => {
    if (!files) return;

    const node = await initAudio();
    
    if (audioCtxRef.current?.state === 'suspended') {
      await audioCtxRef.current.resume();
    }
    
    // Sort files to ensure .sf2 is processed before .mid
    const fileArray = Array.from(files).sort((a, b) => {
      const aSf2 = a.name.toLowerCase().endsWith('.sf2') ? -1 : 1;
      const bSf2 = b.name.toLowerCase().endsWith('.sf2') ? -1 : 1;
      return aSf2 - bSf2;
    });

    let soundFontAvailable = hasSoundFontRef.current;

    for (let i = 0; i < fileArray.length; i++) {
      const file = fileArray[i];
      const arrayBuffer = await file.arrayBuffer();
      if (file.name.toLowerCase().endsWith('.sf2')) {
        setStatus('Loading SoundFont...');
        soundFontAvailable = true;
        hasSoundFontRef.current = true;
        node.port.postMessage({
          type: 'LOAD_SF2',
          payload: { sf2Buffer: arrayBuffer }
        }, [arrayBuffer]);
      } else if (file.name.toLowerCase().endsWith('.mid') || file.name.toLowerCase().endsWith('.midi')) {
        if (!soundFontAvailable) {
          setStatus('Load a SoundFont (.sf2) before opening MIDI.');
          continue;
        }

        setStatus('Loading MIDI...');
        setCurrentSong(file.name);
        node.port.postMessage({
          type: 'LOAD_MIDI',
          payload: { midiBuffer: arrayBuffer }
        }, [arrayBuffer]);
      }
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    processFiles(e.dataTransfer.files);
  };

  const handleDragOver = (e: React.DragEvent) => e.preventDefault();

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    processFiles(e.target.files);
    // Reset input so the same file can be selected again if needed
    if (e.target) e.target.value = '';
  };

  const togglePlay = () => {
    if (!workletNodeRef.current) return;
    if (isPlaying) {
      workletNodeRef.current.port.postMessage({ type: 'PAUSE' });
      setIsPlaying(false);
    } else {
      if (audioCtxRef.current?.state === 'suspended') {
        audioCtxRef.current.resume();
      }
      workletNodeRef.current.port.postMessage({ type: 'PLAY' });
      setIsPlaying(true);
    }
  };

  const handleOpenFiles = () => {
    void initAudio();
    fileInputRef.current?.click();
  };

  return (
    <div 
      className="relative flex flex-col items-center justify-center h-full w-full bg-black text-white overflow-hidden"
      onDrop={handleDrop}
      onDragOver={handleDragOver}
    >
      <input 
        type="file" 
        multiple 
        accept=".sf2,.mid,.midi" 
        className="hidden" 
        ref={fileInputRef} 
        onChange={handleFileInput}
      />

      {timeViewRef.current && notes.length > 0 && (
        <Visualizer timeView={timeViewRef.current} notes={notes} />
      )}
      
      {/* Intro/Status Overlay */}
      {status && (
        <div 
          onClick={handleOpenFiles}
          className="z-10 border-2 border-dashed border-gray-600 bg-black bg-opacity-70 backdrop-blur-sm rounded-xl p-12 w-full max-w-2xl text-center flex flex-col items-center justify-center cursor-pointer hover:bg-opacity-80 transition-all hover:border-gray-400 hover:scale-105"
        >
          <Music className="w-16 h-16 mb-4 text-gray-400" />
          <h1 className="text-4xl font-bold mb-4 tracking-tight">Wasm MIDI Player</h1>
          <p className="text-xl text-gray-300 mb-2">{status}</p>
          <p className="text-sm text-gray-500 uppercase tracking-widest mt-4">Click or Drag & Drop .mid</p>
        </div>
      )}

      {/* Bottom Control Bar */}
      {!status && notes.length > 0 && (
        <div className="absolute bottom-0 left-0 w-full h-20 bg-gradient-to-t from-black to-transparent flex items-end justify-center pb-6 px-8 z-20 pointer-events-none">
          <div className="flex items-center space-x-6 bg-black bg-opacity-80 border border-gray-800 backdrop-blur-md px-6 py-3 rounded-full pointer-events-auto shadow-2xl">
            <button 
              onClick={togglePlay}
              className="text-white hover:text-[#ff0055] transition-colors focus:outline-none"
            >
              {isPlaying ? <Pause className="w-8 h-8 fill-current" /> : <Play className="w-8 h-8 fill-current" />}
            </button>

            <div className="flex flex-col max-w-xs overflow-hidden">
              <span className="text-xs text-gray-500 uppercase tracking-widest font-semibold truncate">Now Playing</span>
              <span className="text-sm text-gray-200 font-medium truncate">{currentSong}</span>
            </div>

            <div className="w-px h-8 bg-gray-800 mx-2"></div>

            <button 
              onClick={handleOpenFiles}
              className="flex items-center space-x-2 text-gray-400 hover:text-white transition-colors focus:outline-none"
            >
              <FolderOpen className="w-5 h-5" />
              <span className="text-sm font-medium">Load MIDI</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
