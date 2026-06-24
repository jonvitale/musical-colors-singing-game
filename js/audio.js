/**
 * AuraSing Audio Engine
 * Coordinates microphone input, real-time pitch detection, vocal register analysis, 
 * and visualization rendering on a single, bulletproof requestAnimationFrame loop.
 */

export class AudioEngine {
    constructor() {
        this.audioContext = null;
        this.analyser = null;
        this.microphone = null;
        this.stream = null;
        this.isPlaying = false;
        
        // Configurations
        this.fftSize = 2048;
        this.selectedDeviceId = null;
        this.minVolumeThreshold = 20; // Ignore room hum / background noise
        
        // Pitch/Register status
        this.currentHz = 0;
        this.currentMidi = 0;
        this.currentNoteName = "";
        this.currentCents = 0;
        this.currentRegister = "unknown"; // "chest", "head", or "unknown"
        this.currentVolume = 0; // scaled 0 - 100
        
        // Callbacks
        this.onPitchCallback = null;
        this.onRegisterCallback = null;
        this.onVolumeCallback = null;
        
        // Pitch stability history
        this.pitchHistory = [];
        this.historyLength = 15;
        this.rafId = null; // Processing frame reference
        this.vizRafId = null; // Visualizer frame reference

        // Median and dropout smoothing
        this.hzHistory = [];
        this.consecutiveDropouts = 0;
    }

    /**
     * Request microphone access and initialize Web Audio context
     */
    async start() {
        if (this.isPlaying) return;

        try {
            // Get user microphone stream (using selected input device if configured)
            const constraints = {
                audio: this.selectedDeviceId ? { deviceId: { exact: this.selectedDeviceId } } : true
            };
            this.stream = await navigator.mediaDevices.getUserMedia(constraints);

            // Initialize AudioContext
            const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
            this.audioContext = new AudioCtxClass();
            
            // Dynamically set FFT size based on sample rate to support high-end audio interfaces (like 96kHz)
            if (this.audioContext.sampleRate >= 96000) {
                this.fftSize = 4096;
            } else {
                this.fftSize = 2048;
            }
            
            // Explicitly resume AudioContext (critical for modern browser security policies)
            if (this.audioContext.state === "suspended") {
                await this.audioContext.resume();
            }
            
            // Create microphone source and analyser
            this.microphone = this.audioContext.createMediaStreamSource(this.stream);
            
            // Create BiquadFilterNode to cut out sub-75Hz room rumble/noise hum (keeps F0 clean)
            this.hpFilter = this.audioContext.createBiquadFilter();
            this.hpFilter.type = "highpass";
            this.hpFilter.frequency.value = 50;

            this.analyser = this.audioContext.createAnalyser();
            this.analyser.fftSize = this.fftSize;
            this.analyser.smoothingTimeConstant = 0.4;
            
            // Connect mic -> highpass filter -> analyser
            this.microphone.connect(this.hpFilter);
            this.hpFilter.connect(this.analyser);

            // Create a silent GainNode connected to destination to force Chrome to process this branch
            const silentGain = this.audioContext.createGain();
            silentGain.gain.value = 0;
            this.analyser.connect(silentGain);
            silentGain.connect(this.audioContext.destination);
            
            this.isPlaying = true;
            this._processingLoop(); // Start the background pitch detection loop
            console.log("Audio Engine started successfully.");
            return true;
        } catch (err) {
            console.error("Failed to initialize audio engine:", err);
            throw err;
        }
    }

    /**
     * Stop the audio stream and animation loops
     */
    stop() {
        if (!this.isPlaying) return;

        this.isPlaying = false;
        
        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
        if (this.vizRafId) {
            cancelAnimationFrame(this.vizRafId);
            this.vizRafId = null;
        }

        if (this.microphone) {
            this.microphone.disconnect();
        }
        if (this.stream) {
            this.stream.getTracks().forEach(track => track.stop());
        }
        if (this.audioContext && this.audioContext.state !== "closed") {
            this.audioContext.close();
        }

        this.currentHz = 0;
        this.currentNoteName = "";
        this.currentRegister = "unknown";
        this.pitchHistory = [];
        this.hzHistory = [];
        this.consecutiveDropouts = 0;
        console.log("Audio Engine stopped.");
    }

    /**
     * Background processing loop for pitch and register estimation
     */
    _processingLoop() {
        if (!this.isPlaying) return;

        // Schedule next processing frame
        this.rafId = requestAnimationFrame(() => this._processingLoop());

        // Fetch raw PCM time-domain and frequency data
        const timeData = new Float32Array(this.fftSize);
        this.analyser.getFloatTimeDomainData(timeData);

        const sampleRate = this.audioContext.sampleRate;

        // 1. Calculate RMS volume
        let sum = 0;
        for (let i = 0; i < timeData.length; i++) {
            sum += timeData[i] * timeData[i];
        }
        const rms = Math.sqrt(sum / timeData.length);
        const db = 20 * Math.log10(Math.max(rms, 0.0001)); // Map DB
        this.currentVolume = Math.max(0, Math.min(100, (db + 60) * 1.6)); // Map to 0-100 scale

        if (this.onVolumeCallback) {
            this.onVolumeCallback(this.currentVolume);
        }

        // 2. Process Pitch & Registers
        if (this.currentVolume >= this.minVolumeThreshold) { // Silent gating threshold
            const hz = this._detectPitchAutocorrelation(timeData, sampleRate);
            
            if (hz > 0 && hz < 1200) {
                this.consecutiveDropouts = 0;
                this.hzHistory.push(hz);
                if (this.hzHistory.length > 5) {
                    this.hzHistory.shift();
                }
            } else {
                this.consecutiveDropouts = (this.consecutiveDropouts || 0) + 1;
                if (this.consecutiveDropouts >= 3) {
                    this.hzHistory = [];
                }
            }

            if (this.hzHistory.length > 0) {
                const smoothedHz = this._getMedian(this.hzHistory);
                this.currentHz = smoothedHz;
                const noteData = this._hzToNote(smoothedHz);
                this.currentMidi = noteData.midi;
                this.currentNoteName = noteData.name;
                this.currentCents = noteData.cents;

                // Track stability history (for vocal breaks)
                this.pitchHistory.push({ hz: smoothedHz, midi: this.currentMidi, time: Date.now() });
                if (this.pitchHistory.length > this.historyLength) {
                    this.pitchHistory.shift();
                }

                // Check for vocal break transition
                this._detectPitchBreak();

                // Evaluate register using FFT
                const bufferLength = this.analyser.frequencyBinCount;
                const fftData = new Float32Array(bufferLength);
                this.analyser.getFloatFrequencyData(fftData);
                const register = this._detectVocalRegister(smoothedHz, fftData);
                if (register !== this.currentRegister) {
                    this.currentRegister = register;
                    if (this.onRegisterCallback) this.onRegisterCallback(register);
                }

                if (this.onPitchCallback) {
                    this.onPitchCallback(this.currentHz, this.currentNoteName, this.currentCents);
                }
            } else {
                this.currentHz = 0;
                this.currentNoteName = "--";
                this.currentRegister = "unknown";
                if (this.onPitchCallback) this.onPitchCallback(0, "--", 0);
            }
        } else {
            // Silence: reset current values
            this.currentHz = 0;
            this.currentNoteName = "--";
            this.currentRegister = "unknown";
            this.hzHistory = [];
            this.consecutiveDropouts = 0;
            if (this.onPitchCallback) this.onPitchCallback(0, "--", 0);
            if (this.onRegisterCallback) this.onRegisterCallback("No Audio");
        }
    }

    /**
     * Set event listeners
     */
    onPitch(callback) { this.onPitchCallback = callback; }
    onRegister(callback) { this.onRegisterCallback = callback; }
    onVolume(callback) { this.onVolumeCallback = callback; }

    /**
     * Enumerate available microphone inputs
     */
    async getAudioInputDevices() {
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            return devices
                .filter(device => device.kind === 'audioinput')
                .map(device => ({
                    deviceId: device.deviceId,
                    label: device.label || 'Microphone'
                }));
        } catch (e) {
            console.error("Failed to list audio input devices:", e);
            return [];
        }
    }

    /**
     * Draw visual oscilloscope waveform and FFT bars (Pure rendering)
     */
    drawVisuals(fftCanvas, waveCanvas) {
        if (!this.analyser) return;

        const fftCtx = fftCanvas.getContext("2d");
        const waveCtx = waveCanvas.getContext("2d");

        const fftWidth = fftCanvas.width;
        const fftHeight = fftCanvas.height;
        const waveWidth = waveCanvas.width;
        const waveHeight = waveCanvas.height;

        const bufferLength = this.analyser.frequencyBinCount;
        
        // Byte arrays for fast canvas rendering
        const dataArrayFft = new Uint8Array(bufferLength);
        const dataArrayTime = new Uint8Array(bufferLength);

        const drawLoop = () => {
            if (!this.isPlaying) return;

            // Schedule next frame
            this.vizRafId = requestAnimationFrame(drawLoop);

            // Fetch byte data for rendering
            this.analyser.getByteFrequencyData(dataArrayFft);
            this.analyser.getByteTimeDomainData(dataArrayTime);

            // 1. Render Waveform (Oscilloscope)
            waveCtx.fillStyle = "#070910";
            waveCtx.fillRect(0, 0, waveWidth, waveHeight);
            
            waveCtx.lineWidth = 2;
            waveCtx.strokeStyle = "rgba(6, 182, 212, 0.4)";
            waveCtx.beginPath();

            const sliceWidth = waveWidth / bufferLength;
            let x = 0;

            for (let i = 0; i < bufferLength; i++) {
                const v = dataArrayTime[i] / 128.0;
                const y = (v * waveHeight) / 2;

                if (i === 0) {
                    waveCtx.moveTo(x, y);
                } else {
                    waveCtx.lineTo(x, y);
                }

                x += sliceWidth;
            }

            waveCtx.lineTo(waveWidth, waveHeight / 2);
            waveCtx.stroke();

            // 2. Render FFT Bars
            fftCtx.fillStyle = "#070910";
            fftCtx.fillRect(0, 0, fftWidth, fftHeight);

            const barWidth = (fftWidth / 128) - 1;
            let barX = 0;
            const sampleRate = this.audioContext.sampleRate;

            for (let i = 0; i < 128; i++) {
                const barHeight = (dataArrayFft[i] / 255) * fftHeight * 0.95;

                const percent = i / 128;
                let color = "rgba(99, 102, 241, 0.85)";
                if (percent > 0.6) {
                    color = "rgba(236, 72, 153, 0.85)";
                } else if (percent > 0.3) {
                    color = "rgba(168, 85, 247, 0.85)";
                }

                fftCtx.fillStyle = color;
                fftCtx.fillRect(barX, fftHeight - barHeight, barWidth, barHeight);

                // Highlight harmonics
                if (this.currentHz > 0) {
                    const binWidth = sampleRate / this.fftSize;
                    const f0Bin = Math.round(this.currentHz / binWidth);
                    
                    for (let h = 1; h <= 4; h++) {
                        const targetBin = f0Bin * h;
                        if (i === targetBin && targetBin < 128) {
                            fftCtx.strokeStyle = "#ffffff";
                            fftCtx.lineWidth = 1.5;
                            fftCtx.beginPath();
                            fftCtx.arc(barX + barWidth/2, fftHeight - barHeight - 8, 4, 0, 2 * Math.PI);
                            fftCtx.stroke();
                        }
                    }
                }

                barX += barWidth + 1;
            }
        };

        // Trigger loop
        if (this.vizRafId) cancelAnimationFrame(this.vizRafId);
        drawLoop();
    }

    /**
     * Pitch detection using Time Domain Autocorrelation
     */
    _detectPitchAutocorrelation(buffer, sampleRate) {
        const size = buffer.length;
        const W = Math.floor(size / 2);
        const minPeriod = Math.floor(sampleRate / 1200);
        const maxPeriod = Math.min(Math.floor(sampleRate / 50), size - W);

        if (minPeriod >= maxPeriod) return -1;

        // Compute energy of the first half of the window (period = 0)
        let r0 = 0;
        for (let i = 0; i < W; i++) {
            r0 += buffer[i] * buffer[i];
        }

        if (r0 < 0.001) return -1; // Protect against low energy / silence

        // Calculate shifted window energies for each period using sliding window
        const energies = new Float32Array(maxPeriod + 1);
        energies[0] = r0;
        for (let period = 1; period <= maxPeriod; period++) {
            const prevVal = buffer[period - 1];
            const newVal = buffer[period + W - 1];
            energies[period] = energies[period - 1] - prevVal * prevVal + newVal * newVal;
            if (energies[period] < 0) energies[period] = 0;
        }

        // Calculate Normalized Square Difference Function (NSDF)
        // nsdf[period] = 2.0 * correlation / (r0 + energies[period])
        const nsdf = new Float32Array(maxPeriod + 1);
        for (let period = minPeriod; period <= maxPeriod; period++) {
            let correlation = 0;
            for (let i = 0; i < W; i++) {
                correlation += buffer[i] * buffer[i + period];
            }
            const denom = r0 + energies[period];
            nsdf[period] = denom > 1e-6 ? (2.0 * correlation) / denom : 0;
        }

        // Find local peaks in the NSDF
        const peaks = [];
        for (let period = minPeriod + 1; period < maxPeriod; period++) {
            if (nsdf[period] > nsdf[period - 1] && nsdf[period] > nsdf[period + 1]) {
                if (nsdf[period] > 0.45) { // Minimum peak threshold
                    peaks.push({ period: period, value: nsdf[period] });
                }
            }
        }

        if (peaks.length === 0) return -1;

        // Find the absolute maximum peak value
        let maxVal = 0;
        for (const p of peaks) {
            if (p.value > maxVal) {
                maxVal = p.value;
            }
        }

        // Select the earliest peak (highest frequency fundamental) that is at least
        // 90% as strong as the global maximum peak to resolve sub-harmonic octave division.
        const threshold = maxVal * 0.90;
        let bestPeak = null;
        for (const p of peaks) {
            if (p.value >= threshold) {
                bestPeak = p;
                break;
            }
        }

        if (bestPeak) {
            let period = bestPeak.period;
            
            // Apply parabolic sub-sample interpolation
            const s0 = nsdf[period - 1];
            const s1 = nsdf[period];
            const s2 = nsdf[period + 1];
            const denominator = (s0 - 2 * s1 + s2);
            if (Math.abs(denominator) > 1e-4) {
                const delta = 0.5 * (s0 - s2) / denominator;
                period = period + delta;
            }

            return sampleRate / period;
        }

        return -1;
    }

    _getMedian(arr) {
        const sorted = [...arr].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        if (sorted.length % 2 !== 0) {
            return sorted[mid];
        }
        return (sorted[mid - 1] + sorted[mid]) / 2;
    }

    _getCorrelationValue(buffer, period) {
        let correlation = 0;
        for (let i = 0; i < buffer.length / 2; i++) {
            correlation += buffer[i] * buffer[i + period];
        }
        return correlation;
    }

    _hzToNote(hz) {
        const noteNames = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
        const midiFloat = 12 * Math.log2(hz / 440) + 69;
        const midi = Math.round(midiFloat);
        const cents = Math.round((midiFloat - midi) * 100);
        
        const noteIndex = (midi % 12 + 12) % 12;
        const octave = Math.floor(midi / 12) - 1;
        
        return {
            midi: midi,
            name: noteNames[noteIndex] + octave,
            cents: cents
        };
    }

    /**
     * Real-time FFT analysis for chest vs. head voice
     */
    _detectVocalRegister(hz, fftData) {
        const sampleRate = this.audioContext.sampleRate;
        const binWidth = sampleRate / this.fftSize;

        // 1. Locate F0 bin
        const f0Bin = Math.round(hz / binWidth);
        const f0Energy = this._getEnergyAroundBin(fftData, f0Bin);

        // 2. Locate harmonics
        const h2Bin = Math.round((hz * 2) / binWidth);
        const h3Bin = Math.round((hz * 3) / binWidth);
        const h4Bin = Math.round((hz * 4) / binWidth);

        const h2Energy = this._getEnergyAroundBin(fftData, h2Bin);
        const h3Energy = this._getEnergyAroundBin(fftData, h3Bin);
        const h4Energy = this._getEnergyAroundBin(fftData, h4Bin);

        // 3. Convert dB values to linear power scale and sum
        const linF0 = Math.pow(10, f0Energy / 10);
        const linH2 = Math.pow(10, h2Energy / 10);
        const linH3 = Math.pow(10, h3Energy / 10);
        const linH4 = Math.pow(10, h4Energy / 10);
        const linHarmonics = linH2 + linH3 + linH4;

        const ratio = linF0 / (linHarmonics + 1e-9);

        if (ratio > 2.8) {
            return "head";
        } else if (ratio < 1.6) {
            return "chest";
        }
        
        return this.currentRegister === "unknown" ? "chest" : this.currentRegister;
    }

    _getEnergyAroundBin(fftData, centerBin) {
        const radius = 2;
        let maxVal = -160;

        for (let i = -radius; i <= radius; i++) {
            const index = centerBin + i;
            if (index >= 0 && index < fftData.length) {
                if (fftData[index] > maxVal) {
                    maxVal = fftData[index];
                }
            }
        }
        return maxVal;
    }

    _detectPitchBreak() {
        if (this.pitchHistory.length < 3) return;

        const current = this.pitchHistory[this.pitchHistory.length - 1];
        const previous = this.pitchHistory[this.pitchHistory.length - 2];

        const semitoneDiff = Math.abs(current.midi - previous.midi);
        const timeDiff = current.time - previous.time;

        if (semitoneDiff >= 3 && timeDiff < 80) {
            const event = new CustomEvent("vocal-break", {
                detail: {
                    lowNote: previous.midi,
                    highNote: current.midi,
                    noteName: previous.midi < current.midi ? this._hzToNote(previous.hz).name : this._hzToNote(current.hz).name,
                    midi: Math.round((current.midi + previous.midi) / 2)
                }
            });
            window.dispatchEvent(event);
        }
    }
}
