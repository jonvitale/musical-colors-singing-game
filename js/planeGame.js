/**
 * AuraSing - Land the Plane Mini-Game Engine
 * Implements vocal-controlled flight, Tone.js cadences, and resolution ear training mechanics.
 */

const diatonicOffsets = [-12, -10, -8, -7, -5, -3, -1, 0, 2, 4, 5, 7, 9, 11, 12];
const rowSyllables = ["Do", "Re", "Mi", "Fa", "So", "La", "Ti", "Do", "Re", "Mi", "Fa", "So", "La", "Ti", "Do"];
const rowColors = [
    "#FFFFFF", // Do (Row 0)
    "#FF007F", // Re
    "#00FF00", // Mi
    "#FF0000", // Fa
    "#0000FF", // So
    "#FFA500", // La
    "#40E0D0", // Ti (Row 6)
    "#FFFFFF", // Do (Row 7 - Middle Tonic)
    "#FF007F", // Re
    "#00FF00", // Mi
    "#FF0000", // Fa
    "#0000FF", // So
    "#FFA500", // La
    "#40E0D0", // Ti (Row 13)
    "#FFFFFF"  // Do (Row 14 - High Do)
];

// List of available keys and their MIDI tonic centers (centered in octave 3/4)
const KEYS = [
    { name: "C Major", tonic: 60 },
    { name: "C# Major", tonic: 61 },
    { name: "D Major", tonic: 62 },
    { name: "Eb Major", tonic: 63 },
    { name: "E Major", tonic: 64 },
    { name: "F Major", tonic: 53 },
    { name: "F# Major", tonic: 54 },
    { name: "G Major", tonic: 55 },
    { name: "Ab Major", tonic: 56 },
    { name: "A Major", tonic: 57 },
    { name: "Bb Major", tonic: 58 },
    { name: "B Major", tonic: 59 }
];

// Common diatonic resolution paths relative to Do (rows 0, 7, 14)
const RESOLUTION_PATHS = [
    // Level 1: 2-note paths
    { name: "Re -> Do", path: [8, 7], level: 1 },
    { name: "Ti -> Do", path: [6, 7], level: 1 },
    
    // Level 2: 3-note paths
    { name: "Mi -> Re -> Do", path: [9, 8, 7], level: 2 },
    { name: "La -> Ti -> Do", path: [5, 6, 7], level: 2 },
    
    // Level 3: 4-note paths
    { name: "Fa -> Mi -> Re -> Do", path: [10, 9, 8, 7], level: 3 },
    { name: "So -> La -> Ti -> Do", path: [11, 12, 13, 14], level: 3 },
    
    // Level 4: 5-note paths
    { name: "So -> Fa -> Mi -> Re -> Do", path: [11, 10, 9, 8, 7], level: 4 },
    { name: "Fa -> So -> La -> Ti -> Do", path: [3, 4, 5, 6, 7], level: 4 },
    
    // Level 5: 6-note paths
    { name: "La -> So -> Fa -> Mi -> Re -> Do", path: [12, 11, 10, 9, 8, 7], level: 5 }
];

export class PlaneGame {
    constructor(audioEngine) {
        this.audio = audioEngine;
        
        // Game Settings & State
        this.score = 0;
        this.lives = 3;
        this.level = 1;
        this.isPlaying = false;
        
        this.activeKey = KEYS[0];
        this.planeX = 225;
        this.planeY = 540;
        this.planeTargetX = 225;
        this.planeTargetY = 540;
        this.planeSpeed = 1.6;
        this.planeAngle = 0;
        this.lastPlaneX = 225;
        this.lastPlaneY = 540;
        
        this.particles = [];
        this.dots = [];
        this.runwayRow = 7;
        
        this.activeSequence = [];
        this.gameState = "idle"; // "idle", "setup-cadence", "flight", "crash-wait", "victory-wait", "game-over"
        this.stateTimer = 0;
        
        this.isSynthInitialized = false;
        this.synth = null;
        this.rafId = null;
        this.audioTimeouts = [];

        this.consecutiveLandings = 0;
        this.startBtnBound = false;
        this.lastStartRow = null;

        // Voice input stability tracking
        this.lastDetectedRow = null;
        this.stableRow = null;
        this.stableRowCounter = 0;
    }

    _resizeCanvas() {
        if (!this.canvas) return;
        const container = this.canvas.parentElement;
        if (container) {
            const rect = container.getBoundingClientRect();
            this.canvas.width = rect.width || 450;
            this.canvas.height = rect.height || 600;
        } else {
            this.canvas.width = 450;
            this.canvas.height = 600;
        }
    }

    _clearAllAudioTimeouts() {
        if (this.audioTimeouts) {
            this.audioTimeouts.forEach(t => clearTimeout(t));
            this.audioTimeouts = [];
        }
    }

    /**
     * Set up UI view and select optimal comfortable key
     */
    init(playerProfile) {
        // Retrieve Canvas & DOM elements dynamically to avoid page load crashes if cached/missing
        this.canvas = document.getElementById("canvas-plane-game");
        if (!this.canvas) return; // Silent exit if DOM elements are missing
        
        this._resizeCanvas();
        
        // Bind window resize event once to adjust canvas resolution dynamically
        if (!this.resizeListenerBound) {
            window.addEventListener("resize", () => {
                if (this.isPlaying && this.canvas) {
                    this._resizeCanvas();
                }
            });
            this.resizeListenerBound = true;
        }

        this.ctx = this.canvas.getContext("2d");
        this.scoreEl = document.getElementById("game-score");
        this.livesEl = document.getElementById("game-lives");
        this.levelEl = document.getElementById("game-level");
        this.keyLabelEl = document.getElementById("game-key-label");
        
        this.overlayEl = document.getElementById("game-message-overlay");
        this.overlayTitleEl = document.getElementById("game-overlay-title");
        this.overlayBodyEl = document.getElementById("game-overlay-body");
        this.startBtnEl = document.getElementById("btn-start-game-play");
        
        this.noteBadgeEl = document.getElementById("game-note-badge");
        this.noteLabelEl = document.getElementById("game-note-label");

        // Query practice elements
        this.practicePlayBtn = document.getElementById("btn-practice-play-pause");
        this.practiceCanvas = document.getElementById("canvas-practice-visualization");
        if (this.practiceCanvas) {
            this.practiceCtx = this.practiceCanvas.getContext("2d");
        }
        
        // Initialize practice variables if not already set
        if (this.isPracticePlaying === undefined) this.isPracticePlaying = false;
        if (!this.practiceTimeouts) this.practiceTimeouts = [];
        if (!this.practiceDots) this.practiceDots = [];
        this.practiceRafId = null;

        // Bind Start Button exactly once
        if (this.startBtnEl && !this.startBtnBound) {
            this.startBtnEl.addEventListener("click", () => this.handleOverlayButtonAction());
            this.startBtnBound = true;
        }

        // Bind Practice Play/Pause Button exactly once
        if (this.practicePlayBtn && !this.practicePlayBtnBound) {
            this.practicePlayBtn.addEventListener("click", () => this.togglePracticeMode());
            this.practicePlayBtnBound = true;
        }

        // Retrieve slider elements
        this.sliderEl = document.getElementById("slider-tonal-center");
        this.sliderDisplayEl = document.getElementById("slider-note-display");
        this.keyLabelEl = document.getElementById("game-key-label");
        
        // Enable slider on init
        if (this.sliderEl) {
            this.sliderEl.disabled = false;
        }

        // Bind slider change listener once
        if (this.sliderEl && !this.sliderListenerBound) {
            this.sliderEl.addEventListener("input", (e) => {
                const midiVal = parseInt(e.target.value);
                this._updateActiveTonalCenter(midiVal);
            });
            this.sliderListenerBound = true;
        }

        // Default to G3 (MIDI 55) if range tester didn't run, or find optimal key from profile
        let defaultMidi = 55;
        if (playerProfile) {
            const optimal = this._selectOptimalKey(playerProfile);
            if (optimal) {
                defaultMidi = optimal.tonic;
            }
        }
        
        // Reset scores
        this.score = 0;
        this.lives = 3;
        this.level = 1;
        this.consecutiveLandings = 0;
        this.isPlaying = true;
        this.gameState = "idle";
        
        if (this.scoreEl) this.scoreEl.textContent = this.score;
        if (this.levelEl) this.levelEl.textContent = this.level;
        this._updateLivesUI();
        
        // Update active key, display, and path
        this._updateActiveTonalCenter(defaultMidi);
        if (this.sliderEl) {
            this.sliderEl.value = defaultMidi;
        }

        // Show start overlay
        if (this.overlayEl) {
            this.overlayEl.classList.remove("hidden");
        }
        if (this.overlayTitleEl) {
            this.overlayTitleEl.textContent = "LAND THE PLANE";
        }
        if (this.startBtnEl) {
            this.startBtnEl.textContent = "Start Flight";
        }
        
        // Reset plane coordinates
        const colWidth = this.canvas.width / 15;
        this.planeX = colWidth * 7 + colWidth / 2; // Middle Do
        this.planeY = this.canvas.height - 60;
        this.planeTargetX = this.planeX;
        this.lastPlaneX = this.planeX;
        this.planeAngle = 0;
        this.particles = [];
        this.dots = [];
        
        // Start Canvas drawing loop immediately so grid renders in idle state
        if (this.rafId) cancelAnimationFrame(this.rafId);
        this._gameLoop();
    }

    /**
     * Start the actual game flight round
     */
    async startRound() {
        this._stopPractice();
        
        if (!this.isSynthInitialized) {
            await Tone.start();
            this.synth = new Tone.PolySynth(Tone.Synth, {
                oscillator: { type: "triangle" },
                envelope: { attack: 0.02, decay: 0.1, sustain: 0.6, release: 0.4 },
                volume: -6
            }).toDestination();
            this.isSynthInitialized = true;
        }

        // Generate diatonic resolution path based on level
        this._generatePathForLevel();

        // Start calibration setup cadence
        this.gameState = "setup-cadence";
        this.stateTimer = Date.now();
        this.overlayEl.classList.add("hidden");
        
        if (this.sliderEl) {
            this.sliderEl.disabled = true;
        }

        this._clearAllAudioTimeouts();

        // Play Grounding Cadence (always play the center tonic, row 7, i.e. this.activeKey.tonic)
        const centerTonicMidi = this.activeKey.tonic; 
        const noteName = Tone.Midi(centerTonicMidi).toNote();
        
        const t1 = setTimeout(() => {
            if (this.synth && this.gameState === "setup-cadence") {
                this.synth.triggerAttackRelease(noteName, "8n");
            }
        }, 0);
        
        const t2 = setTimeout(() => {
            if (this.synth && this.gameState === "setup-cadence") {
                this.synth.triggerAttackRelease(noteName, "8n");
            }
        }, 400);
        
        const t3 = setTimeout(() => {
            if (this.synth && this.gameState === "setup-cadence") {
                this.synth.triggerAttackRelease(noteName, "8n");
            }
        }, 800);
        
        this.audioTimeouts.push(t1, t2, t3);
        
        // Make sure audio engine is running
        if (!this.audio.isPlaying) {
            try {
                await this.audio.start();
                
                // Auto-select "Internal Mic" on game start if no device is set yet!
                if (!this.audio.selectedDeviceId) {
                    const devices = await this.audio.getAudioInputDevices();
                    const internalMic = devices.find(d => d.label.toLowerCase().includes("internal"));
                    if (internalMic) {
                        this.audio.selectedDeviceId = internalMic.deviceId;
                        localStorage.setItem("aurasing_device_id", internalMic.deviceId);
                        // Restart stream to apply changes
                        this.audio.stop();
                        await this.audio.start();
                    }
                }
            } catch (e) {
                console.error("Game failed to start mic input stream:", e);
            }
        }
    }

    /**
     * Exit the game, stop sounds and animation loops
     */
    exit() {
        this._stopPractice();
        this._clearAllAudioTimeouts();
        this.isPlaying = false;
        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
        if (this.synth) {
            this.synth.releaseAll();
        }
        this.audio.stop();
    }

    /**
     * Main action button on overlay
     */
    handleOverlayButtonAction() {
        if (this.gameState === "idle") {
            this.startRound();
        } else if (this.gameState === "game-over") {
            // Restart
            this.init();
            this.startRound();
        }
    }

    /**
     * Select key center closest to user's median vocal range bounds
     */
    _selectOptimalKey(playerProfile) {
        const low = (playerProfile && playerProfile.lowMidi) ? playerProfile.lowMidi : 38;
        const high = (playerProfile && playerProfile.highMidi) ? playerProfile.highMidi : 67;
        
        // Condense the user range by applying a safety margin at both extremes.
        // More buffer on the lower end (5 semitones), less on the upper end (1 semitone).
        const targetLow = low + 5;
        const targetHigh = high - 1;
        
        // We want to find a key whose tonic T satisfies the constraint that the entire game pitch
        // range [T - 12, T + 12] lies inside the comfortable range [targetLow, targetHigh].
        // Since the key can be shifted in octaves (+12 or -12 semitones), we check multiple octaves.
        let validKeys = [];
        for (const key of KEYS) {
            let keyTonic = key.tonic;
            let bestTonic = keyTonic;
            let fits = false;
            
            // Try shifting octave down or up to find a fit
            for (let shift = -24; shift <= 24; shift += 12) {
                const shiftedTonic = keyTonic + shift;
                if (shiftedTonic - 12 >= targetLow && shiftedTonic + 12 <= targetHigh) {
                    bestTonic = shiftedTonic;
                    fits = true;
                    break;
                }
            }
            
            if (fits) {
                validKeys.push({
                    name: key.name,
                    tonic: bestTonic
                });
            }
        }
        
        if (validKeys.length > 0) {
            // Among the valid keys, choose the one closest to the middle of the user's range
            const mid = Math.round((low + high) / 2);
            let bestKey = validKeys[0];
            let minDiff = Infinity;
            for (const key of validKeys) {
                const diff = Math.abs(key.tonic - mid);
                if (diff < minDiff) {
                    minDiff = diff;
                    bestKey = key;
                }
            }
            return bestKey;
        }
        
        // Fallback: If no key fits perfectly, find a shifted key that minimizes the overlap error
        const mid = Math.round((low + high) / 2);
        let bestKey = KEYS[0];
        let minOverrun = Infinity;
        for (const key of KEYS) {
            for (let shift = -24; shift <= 24; shift += 12) {
                const shiftedTonic = key.tonic + shift;
                const lowestReq = shiftedTonic - 12;
                const highestReq = shiftedTonic + 12;
                const overrun = Math.max(0, targetLow - lowestReq) + Math.max(0, highestReq - targetHigh);
                if (overrun < minOverrun) {
                    minOverrun = overrun;
                    bestKey = { name: key.name, tonic: shiftedTonic };
                } else if (overrun === minOverrun) {
                    if (Math.abs(shiftedTonic - mid) < Math.abs(bestKey.tonic - mid)) {
                        bestKey = { name: key.name, tonic: shiftedTonic };
                    }
                }
            }
        }
        return bestKey;
    }

    /**
     * Update active tonal center key, labels, dynamic runway key, and path
     */
    _updateActiveTonalCenter(midiVal) {
        const noteName = Tone.Midi(midiVal).toNote();
        this.activeKey = {
            name: noteName,
            tonic: midiVal
        };
        
        if (this.sliderDisplayEl) {
            this.sliderDisplayEl.textContent = noteName;
        }
        if (this.keyLabelEl) {
            this.keyLabelEl.textContent = noteName;
        }
        
        // Re-generate the path because the key/runway has changed!
        this._generatePathForLevel();
        
        // If practice mode is playing, restart it to match the new key center immediately
        if (this.isPracticePlaying) {
            this._stopPractice();
            this._startPractice();
        }
    }

    /**
     * Update lives indicator elements in header
     */
    _updateLivesUI() {
        let planes = "";
        for (let i = 0; i < 3; i++) {
            planes += i < this.lives ? "✈️ " : "<span style='opacity: 0.25;'>✈️</span> ";
        }
        this.livesEl.innerHTML = planes;
    }

    /**
     * Generate path target coordinates for the canvas
     */
    _generatePathForLevel() {
        // Randomize starting note to any note below or above the tonic (excluding Do notes: 0, 7, 14)
        // Resolves to the closest Do according to:
        // - Lower Re, Mi, Fa (1, 2, 3) resolve down to Lowest Do (0)
        // - Lower So, La, Ti (4, 5, 6) resolve up to Center Do (7)
        // - Upper Re, Mi, Fa (8, 9, 10) resolve down to Center Do (7)
        // - Upper So, La, Ti (11, 12, 13) resolve up to Upper Do (14)
        const paths = {
            1: [1, 0],
            2: [2, 1, 0],
            3: [3, 2, 1, 0],
            4: [4, 5, 6, 7],
            5: [5, 6, 7],
            6: [6, 7],
            8: [8, 7],
            9: [9, 8, 7],
            10: [10, 9, 8, 7],
            11: [11, 12, 13, 14],
            12: [12, 13, 14],
            13: [13, 14]
        };

        const possibleRows = [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13];
        let startRow;
        do {
            const randomIndex = Math.floor(Math.random() * possibleRows.length);
            startRow = possibleRows[randomIndex];
        } while (startRow === this.lastStartRow);
        
        this.lastStartRow = startRow;
        this.activeSequence = paths[startRow];
        
        // Reset coordinates
        const colWidth = this.canvas.width / 15;
        
        // The plane starts on middle Do (row 7)!
        this.planeX = colWidth * 7 + colWidth / 2;
        this.planeY = this.canvas.height - 60;
        this.planeTargetX = this.planeX;
        this.lastPlaneX = this.planeX;
        this.planeAngle = 0;
        this.particles = [];
        
        // Clear old targets
        this.dots = [];
        
        // Runway is the final Do note (which is always the last item in the path)
        this.runwayRow = this.activeSequence[this.activeSequence.length - 1];

        // Place intermediate resolution dots.
        // The final Do is landed on the runway. So we place M = path.length - 1 dots.
        const M = this.activeSequence.length - 1;
        
        // We space the waypoints dynamically.
        // For Level 1, the duration from start to the first waypoint scales across rounds:
        // - First 5 rounds (1-5): 3.0s (180 frames)
        // - Rounds 6-10: 2.5s (150 frames)
        // - Rounds 11-15: 2.0s (120 frames)
        // - Rounds 16-20: 1.5s (90 frames)
        // For other levels, it defaults to 3.0s (180 frames).
        // Subsequent waypoints (and the runway) are spaced 1.2 seconds (72 frames at 60 FPS) apart.
        let firstLegFrames = 180;
        if (this.level === 1) {
            if (this.consecutiveLandings < 5) {
                firstLegFrames = 180; // 3.0s
            } else if (this.consecutiveLandings < 10) {
                firstLegFrames = 150; // 2.5s
            } else if (this.consecutiveLandings < 15) {
                firstLegFrames = 120; // 2.0s
            } else {
                firstLegFrames = 90;  // 1.5s
            }
        }
        
        // Total flight height is from plane start (this.canvas.height - 60) to runway start (80).
        // d_first + M * d_sub = flightDistance
        const startY = this.canvas.height - 60;
        const flightDistance = startY - 80;
        this.planeSpeed = flightDistance / (firstLegFrames + 72 * M);
        
        const d_first = this.planeSpeed * firstLegFrames;
        const d_sub = this.planeSpeed * 72;
        
        for (let i = 0; i < M; i++) {
            const row = this.activeSequence[i];
            const x = colWidth * row + colWidth / 2;
            // First waypoint (i = 0) is at startY - d_first
            // Subsequent waypoints (i > 0) are at y_0 - i * d_sub
            const y = startY - d_first - i * d_sub;
            
            this.dots.push({
                x: x,
                y: y,
                row: row,
                name: rowSyllables[row],
                color: rowColors[row],
                status: "pending"
            });
        }
    }

    /**
     * Main requestAnimationFrame game loop
     */
    _gameLoop() {
        if (!this.isPlaying) return;

        // Queue next frame
        this.rafId = requestAnimationFrame(() => this._gameLoop());

        // Update physics & coordinate parameters
        this._update();

        // Render graphics
        this._render();
    }

    /**
     * Physics updates, microphone tracking, collision, state transition checks
     */
    _update() {
        const colWidth = this.canvas.width / 15;

        // 1. Check Voice Input to control plane target X coordinate ONLY during active flight
        if (this.gameState === "flight") {
            if (this.audio.isPlaying && this.audio.currentVolume >= this.audio.minVolumeThreshold) { // Ignore room hum / breathing
                const currentMidi = this.audio.currentMidi;
                const lowestDoMidi = this.activeKey.tonic - 12;
                const highestDoMidi = this.activeKey.tonic + 12;

                if (currentMidi < lowestDoMidi) {
                    // Out of bounds too low: reset stability and target off-screen left
                    this.stableRowCounter = 0;
                    this.stableRow = null;
                    this.lastDetectedRow = null;
                    this.noteBadgeEl.classList.add("locked");
                    this.noteLabelEl.textContent = `${this.audio.currentNoteName} (Too Low)`;
                    this.planeTargetX = -colWidth;
                } else if (currentMidi > highestDoMidi) {
                    // Out of bounds too high: reset stability and target off-screen right
                    this.stableRowCounter = 0;
                    this.stableRow = null;
                    this.lastDetectedRow = null;
                    this.noteBadgeEl.classList.add("locked");
                    this.noteLabelEl.textContent = `${this.audio.currentNoteName} (Too High)`;
                    this.planeTargetX = this.canvas.width + colWidth;
                } else {
                    const targetRow = this._midiToRow(currentMidi);
                    
                    // Track note stability (require sustained note for 10 frames (~160ms))
                    if (targetRow === this.lastDetectedRow) {
                        this.stableRowCounter++;
                    } else {
                        this.lastDetectedRow = targetRow;
                        this.stableRowCounter = 0;
                    }

                    if (this.stableRowCounter >= 10) {
                        this.stableRow = targetRow;
                    }

                    if (this.stableRow !== null) {
                        this.noteBadgeEl.classList.add("locked");
                        this.noteLabelEl.textContent = `${this.audio.currentNoteName} (${rowSyllables[this.stableRow]})`;
                        
                        const targetX = colWidth * this.stableRow + colWidth / 2;
                        this.planeTargetX = targetX;
                    }
                }
            } else {
                // Reset stability trackers on drop out
                this.stableRowCounter = 0;
                this.stableRow = null;
                this.lastDetectedRow = null;
                this.noteBadgeEl.classList.remove("locked");
                this.noteLabelEl.textContent = "--";
            }

            // Easing interpolation for plane horizontal position
            this.lastPlaneX = this.planeX;
            this.planeX += (this.planeTargetX - this.planeX) * 0.15;
            
            // Calculate plane flight angle based on horizontal velocity (drift)
            const vx = this.planeX - this.lastPlaneX;
            this.planeAngle = Math.max(-0.3, Math.min(0.3, vx * 0.05));
        } else {
            // Lock plane horizontal position and angle during setup-cadence, victory-wait, crash-wait, or idle
            if (this.gameState === "setup-cadence") {
                this.planeX = colWidth * 7 + colWidth / 2;
                this.planeTargetX = this.planeX;
                this.lastPlaneX = this.planeX;
            } else if (this.gameState === "victory-wait") {
                // Keep plane aligned on runway center during landing victory roll
                const runwayX = colWidth * this.runwayRow + colWidth / 2;
                this.planeX = runwayX;
                this.planeTargetX = runwayX;
                this.lastPlaneX = runwayX;
            }
            this.planeAngle = 0;
            this.noteBadgeEl.classList.remove("locked");
            this.noteLabelEl.textContent = "--";
        }

        // 2. State-specific updates
        if (this.gameState === "setup-cadence") {
            // Lock coordinates at start position
            this.planeX = colWidth * 7 + colWidth / 2;
            this.planeY = this.canvas.height - 60;
            this.planeTargetX = this.planeX;
            this.lastPlaneX = this.planeX;
            if (Date.now() - this.stateTimer > 2200) { // Start after tonic rings and a silent pause
                this.gameState = "flight";
            }
        } 
        else if (this.gameState === "flight") {
            // Plane advances vertically upwards
            this.planeY -= this.planeSpeed;

            // Generate particles trailing downward
            if (Math.random() < 0.45) {
                this.particles.push({
                    x: this.planeX + (Math.random() - 0.5) * 6,
                    y: this.planeY + 25, // tail of the plane
                    vx: (Math.random() - 0.5) * 0.4,
                    vy: 2.0 + Math.random() * 2.0, // exhaust blows downward
                    size: 3 + Math.random() * 5,
                    color: "rgba(168, 85, 247, 0.45)", // Glowing purple exhaust trail
                    alpha: 1.0
                });
            }

            // Check collision with intermediate dots
            for (const dot of this.dots) {
                if (dot.status === "pending" && this.planeY <= dot.y) {
                    const planeCol = Math.floor(this.planeX / colWidth);
                    
                    if (planeCol === dot.row) {
                        dot.status = "hit";
                        
                        // Spark particles burst
                        this._createExplosion(dot.x, dot.y, dot.color, 12);
                    } else {
                        // Crash - pass the row index of the note that was missed
                        this._triggerCrash(dot.row);
                        return;
                    }
                }
            }

            // Check landing on the runway (starts at y = 80)
            if (this.planeY <= 80) {
                const planeCol = Math.floor(this.planeX / colWidth);
                
                if (planeCol === this.runwayRow) {
                    // Smoothly land: lock plane coordinates onto runway center
                    const targetX = colWidth * this.runwayRow + colWidth / 2;
                    this.planeTargetX = targetX;
                    this.planeAngle = 0;

                    // Reached the end of runway (top of canvas): victory
                    if (this.planeY <= 30) {
                        this._triggerLandingSuccess();
                    }
                } else {
                    // Missed the runway: crash - pass runway row index
                    this._triggerCrash(this.runwayRow);
                }
            }
        }
        else if (this.gameState === "crash-wait") {
            // Particle physics continue while waiting to reset
            const waitTime = this.crashWaitDuration || 1800;
            if (Date.now() - this.stateTimer > waitTime) {
                if (this.lives <= 0) {
                    this._triggerGameOver();
                } else {
                    this.startRound();
                }
            }
        }
        else if (this.gameState === "victory-wait") {
            if (Date.now() - this.stateTimer > 1800) {
                this.startRound();
            }
        }

        // Update background particles physics
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            p.x += p.vx;
            p.y += p.vy;
            p.alpha -= 0.022;
            if (p.alpha <= 0) {
                this.particles.splice(i, 1);
            }
        }
    }

    /**
     * Map detected pitch to one of the 15 grid rows
     */
    _midiToRow(midi) {
        let bestRow = 7;
        let minDiff = Infinity;
        for (let r = 0; r < 15; r++) {
            const targetMidi = this.activeKey.tonic + diatonicOffsets[r];
            const diff = Math.abs(midi - targetMidi);
            if (diff < minDiff) {
                minDiff = diff;
                bestRow = r;
            }
        }
        return bestRow;
    }

    /**
     * Handle plane crash sequence
     */
    _triggerCrash(missedRow) {
        if (this.gameState === "crash-wait") return;
        this.gameState = "crash-wait";
        this.stateTimer = Date.now();
        this.lives--;
        this._updateLivesUI();

        this._clearAllAudioTimeouts();

        let playDuration = 1800; // default wait duration

        // Play the full sequence of notes leading up to Do so the user receives ear training feedback
        if (this.synth) {
            const playRows = this.activeSequence;
            if (playRows && playRows.length > 0) {
                // Release any notes currently playing to avoid overlap/muddy sound
                this.synth.releaseAll();
                
                playRows.forEach((row, idx) => {
                    const midi = this.activeKey.tonic + diatonicOffsets[row];
                    const noteName = Tone.Midi(midi).toNote();
                    const t = setTimeout(() => {
                        if (this.synth && this.gameState === "crash-wait") {
                            this.synth.triggerAttackRelease(noteName, "4n");
                        }
                    }, idx * 600);
                    this.audioTimeouts.push(t);
                });
                
                // Calculate dynamic wait time (length of played notes + small buffer)
                playDuration = Math.max(1500, playRows.length * 600 + 600);
            } else {
                this.synth.releaseAll();
            }
        }

        this.crashWaitDuration = playDuration;

        // Massive orange/red explosion particles
        this._createExplosion(this.planeX, this.planeY, "#ef4444", 25);
        this._createExplosion(this.planeX + 10, this.planeY - 5, "#f59e0b", 20);
        
        // Solfege horizontal reference bar is replaced with tonal center picker slider
    }

    /**
     * Handle successful landing completion
     */
    _triggerLandingSuccess() {
        this.gameState = "victory-wait";
        this.stateTimer = Date.now();
        this.score += 10;
        this.scoreEl.textContent = this.score;
        this.consecutiveLandings++;

        // Play victory chord arpeggio
        if (this.synth) {
            const now = Tone.now();
            const t = this.activeKey.tonic;
            this.synth.triggerAttackRelease(Tone.Midi(t).toNote(), "8n", now);
            this.synth.triggerAttackRelease(Tone.Midi(t + 4).toNote(), "8n", now + 0.15);
            this.synth.triggerAttackRelease(Tone.Midi(t + 7).toNote(), "8n", now + 0.3);
            this.synth.triggerAttackRelease(Tone.Midi(t + 12).toNote(), "4n", now + 0.45);
        }

        // Green sparkles burst
        this._createExplosion(this.planeX, this.planeY, "#10b981", 30);

        // Increase level after 10 consecutive successful landings (20 for level 1)
        const targetLandings = this.level === 1 ? 20 : 10;
        if (this.consecutiveLandings >= targetLandings) {
            this.level++;
            this.consecutiveLandings = 0;
            this.levelEl.textContent = this.level;
            
            // Add a visual flash overlay
            this.canvas.style.boxShadow = "0 0 25px var(--amber-glow)";
            setTimeout(() => this.canvas.style.boxShadow = "", 800);
        }
    }

    /**
     * Handle game over sequence
     */
    _triggerGameOver() {
        this.gameState = "game-over";
        this.overlayEl.classList.remove("hidden");
        this.overlayTitleEl.textContent = "GAME OVER";
        this.overlayTitleEl.style.color = "var(--pink)";
        this.overlayTitleEl.style.textShadow = "0 0 20px var(--pink-glow)";
        this.overlayBodyEl.innerHTML = `
            You crashed! Good try.<br><br>
            Final Score: <strong style="color: var(--cyan); font-size:1.5rem;">${this.score}</strong><br>
            Max Level Reached: <strong style="color: var(--amber);">${this.level}</strong>
        `;
        this.startBtnEl.textContent = "Try Again";
        if (this.sliderEl) {
            this.sliderEl.disabled = false;
        }
    }

    /**
     * Create explosion particles
     */
    _createExplosion(x, y, color, count) {
        for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = 1.0 + Math.random() * 4.0;
            this.particles.push({
                x: x,
                y: y,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed,
                size: 2 + Math.random() * 5,
                color: color,
                alpha: 1.0
            });
        }
    }

    /**
     * Canvas rendering calls
     */
    _render() {
        const w = this.canvas.width;
        const h = this.canvas.height;
        
        // Clear canvas
        this.ctx.clearRect(0, 0, w, h);

        // 1. Draw horizontal grid lanes
        this._drawGridLines(this.ctx, w, h);

        // 2. Draw runway (landing strip)
        if (this.gameState === "flight" || this.gameState === "setup-cadence" || this.gameState === "victory-wait" || this.gameState === "crash-wait") {
            this._drawRunway(this.ctx, this.runwayRow, w, h);
        }

        // 3. Draw particles trails / bursts
        this._drawParticles(this.ctx);

        // 4. Draw target dots (show immediately during setup cadence)
        if (this.gameState === "flight" || this.gameState === "setup-cadence" || this.gameState === "victory-wait" || this.gameState === "crash-wait") {
            this._drawDots(this.ctx);
        }

        // 5. Draw plane
        if (this.gameState === "flight" || this.gameState === "setup-cadence" || this.gameState === "victory-wait") {
            this._drawPlane(this.ctx, this.planeX, this.planeY, this.planeAngle);
        }

        // 6. Draw special warnings / overlays
        if (this.gameState === "setup-cadence") {
            this._drawSetupCadenceOverlay(this.ctx, w, h);
        } else if (this.gameState === "crash-wait") {
            this._drawCrashOverlay(this.ctx, w, h);
        } else if (this.gameState === "victory-wait") {
            this._drawVictoryOverlay(this.ctx, w, h);
        }
    }

    _drawGridLines(ctx, width, height) {
        const colWidth = width / 15;
        ctx.save();
        for (let c = 0; c < 15; c++) {
            const x = colWidth * c + colWidth / 2;
            
            // Faint vertical line
            ctx.strokeStyle = "rgba(255,255,255,0.035)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, height);
            ctx.stroke();

            // Accent anchor lines on Do columns (0, 7, 14)
            if (c === 0 || c === 7 || c === 14) {
                ctx.strokeStyle = "rgba(255,255,255,0.12)";
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, height);
                ctx.stroke();
            }
        }
        ctx.restore();
    }

    _drawRunway(ctx, row, width, height) {
        const colWidth = width / 15;
        const xCenter = colWidth * row + colWidth / 2;
        const runwayWidth = colWidth * 1.2;
        const xLeft = xCenter - runwayWidth / 2;
        const runwayHeight = 80;

        ctx.save();
        // Base dark runway strip
        ctx.fillStyle = "#161b2e";
        ctx.strokeStyle = "rgba(255,255,255,0.12)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.rect(xLeft, 0, runwayWidth, runwayHeight);
        ctx.fill();
        ctx.stroke();

        // Glowing runway borders
        ctx.shadowColor = "rgba(6, 182, 212, 0.8)";
        ctx.shadowBlur = 10;
        ctx.strokeStyle = "var(--cyan)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(xLeft, 0);
        ctx.lineTo(xLeft, runwayHeight);
        ctx.moveTo(xLeft + runwayWidth, 0);
        ctx.lineTo(xLeft + runwayWidth, runwayHeight);
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Dashed center line
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.moveTo(xCenter, 0);
        ctx.lineTo(xCenter, runwayHeight);
        ctx.stroke();
        ctx.setLineDash([]);

        // Landing lights
        const lightFlash = Math.floor(Date.now() / 400) % 2 === 0;
        ctx.fillStyle = lightFlash ? "var(--amber)" : "#78350f";
        for (let ly = 10; ly < runwayHeight; ly += 25) {
            ctx.beginPath();
            ctx.arc(xLeft, ly, 2.5, 0, 2 * Math.PI);
            ctx.arc(xLeft + runwayWidth, ly, 2.5, 0, 2 * Math.PI);
            ctx.fill();
        }
        
        ctx.fillStyle = "rgba(255, 255, 255, 0.25)";
        ctx.font = `bold 9px var(--font-header)`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        
        ctx.save();
        ctx.translate(xCenter, runwayHeight / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText("RUNWAY - DO", 0, 0);
        ctx.restore();

        ctx.restore();
    }

    _drawParticles(ctx) {
        ctx.save();
        for (const p of this.particles) {
            ctx.fillStyle = p.color;
            ctx.globalAlpha = p.alpha;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size, 0, 2 * Math.PI);
            ctx.fill();
        }
        ctx.restore();
    }

    _drawDots(ctx) {
        ctx.save();
        const w = this.canvas.width;
        for (const dot of this.dots) {
            if (dot.status === "hit") continue;

            const radius = 12;
            
            // Glow
            ctx.shadowColor = dot.color;
            ctx.shadowBlur = 15;
            ctx.fillStyle = dot.color;
            ctx.beginPath();
            ctx.arc(dot.x, dot.y, radius, 0, 2 * Math.PI);
            ctx.fill();
            
            ctx.shadowBlur = 0; // Reset

            // Center core
            ctx.fillStyle = "#ffffff";
            ctx.beginPath();
            ctx.arc(dot.x, dot.y, 4, 0, 2 * Math.PI);
            ctx.fill();

            // Label - white, larger, placed on the side to prevent horizontal clipping
            ctx.fillStyle = "#ffffff";
            ctx.font = "bold 24px var(--font-header)";
            ctx.textBaseline = "middle";
            if (dot.x < w / 2) {
                ctx.textAlign = "left";
                ctx.fillText(dot.name, dot.x + 18, dot.y);
            } else {
                ctx.textAlign = "right";
                ctx.fillText(dot.name, dot.x - 18, dot.y);
            }
        }
        ctx.restore();
    }

    _drawPlane(ctx, x, y, angle) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-Math.PI / 2 + angle);

        // Fuselage (body)
        ctx.fillStyle = "#94a3b8";
        ctx.strokeStyle = "#475569";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(25, 0);
        ctx.bezierCurveTo(20, -6, -15, -6, -20, -3);
        ctx.lineTo(-25, -5);
        ctx.lineTo(-23, 0);
        ctx.lineTo(-25, 5);
        ctx.lineTo(-20, 3);
        ctx.bezierCurveTo(-15, 6, 20, 6, 25, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Cockpit (glowing cyan window)
        ctx.fillStyle = "rgba(6, 182, 212, 0.85)";
        ctx.beginPath();
        ctx.ellipse(10, 0, 4, 2, 0, 0, 2 * Math.PI);
        ctx.fill();

        // Main Wings
        ctx.fillStyle = "#cbd5e1";
        ctx.beginPath();
        ctx.moveTo(5, -4);
        ctx.lineTo(-5, -35);
        ctx.lineTo(-12, -35);
        ctx.lineTo(-5, -4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(5, 4);
        ctx.lineTo(-5, 35);
        ctx.lineTo(-12, 35);
        ctx.lineTo(-5, 4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Tail Wings
        ctx.fillStyle = "#64748b";
        ctx.beginPath();
        ctx.moveTo(-15, -3);
        ctx.lineTo(-22, -14);
        ctx.lineTo(-25, -14);
        ctx.lineTo(-21, -3); // Symmetrical left tail wing
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(-15, 3);
        ctx.lineTo(-22, 14);
        ctx.lineTo(-25, 14);
        ctx.lineTo(-21, 3); // Symmetrical right tail wing
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.restore();
    }

    _drawSetupCadenceOverlay(ctx, width, height) {
        ctx.save();
        ctx.fillStyle = "rgba(6, 9, 19, 0.5)";
        ctx.fillRect(0, 0, width, height);

        ctx.fillStyle = "var(--cyan)";
        ctx.font = "800 1.4rem var(--font-header)";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("LISTEN TO THE TONIC SETUP (DO)...", width / 2, height / 2 - 20);

        // Flash center tonic Do (row 7) column indicator
        const colWidth = width / 15;
        const doX = colWidth * 7;
        const flashIntensity = 0.15 + Math.sin(Date.now() / 100) * 0.1;
        
        ctx.fillStyle = `rgba(255, 255, 255, ${flashIntensity})`;
        ctx.fillRect(doX, 0, colWidth, height);
        ctx.restore();
    }

    _drawCrashOverlay(ctx, width, height) {
        ctx.save();
        ctx.fillStyle = "rgba(239, 68, 68, 0.2)";
        ctx.fillRect(0, 0, width, height);

        ctx.fillStyle = "#ffffff";
        ctx.font = "800 2.2rem var(--font-header)";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.shadowColor = "#ef4444";
        ctx.shadowBlur = 10;
        ctx.fillText("CRASHED!", width / 2, height / 2);
        ctx.restore();
    }

    _drawVictoryOverlay(ctx, width, height) {
        ctx.save();
        ctx.fillStyle = "rgba(16, 185, 129, 0.25)";
        ctx.fillRect(0, 0, width, height);

        ctx.fillStyle = "#ffffff";
        ctx.font = "800 2.2rem var(--font-header)";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.shadowColor = "#10b981";
        ctx.shadowBlur = 10;
        ctx.fillText("LANDING SUCCESSFUL!", width / 2, height / 2);
        ctx.restore();
    }

    // ==========================================
    // EAR TRAINING PRACTICE MODE METHODS
    // ==========================================

    togglePracticeMode() {
        if (this.isPracticePlaying) {
            this._stopPractice();
        } else {
            this._startPractice();
        }
    }

    async _startPractice() {
        if (this.isPracticePlaying) return;
        
        // Initialize Tone.js synth if not already done
        if (!this.isSynthInitialized) {
            await Tone.start();
            this.synth = new Tone.PolySynth(Tone.Synth, {
                oscillator: { type: "triangle" },
                envelope: { attack: 0.02, decay: 0.1, sustain: 0.6, release: 0.4 },
                volume: -6
            }).toDestination();
            this.isSynthInitialized = true;
        }

        this.isPracticePlaying = true;
        
        // Update Play button styling to stop/playing state
        if (this.practicePlayBtn) {
            this.practicePlayBtn.classList.add("playing");
            const iconSpan = this.practicePlayBtn.querySelector(".btn-icon");
            const textSpan = this.practicePlayBtn.querySelector(".btn-text");
            if (iconSpan) iconSpan.textContent = "■";
            if (textSpan) textSpan.textContent = "Stop";
        }

        // Start animation loop
        if (this.practiceRafId) cancelAnimationFrame(this.practiceRafId);
        this._practiceLoop();

        // Start playing note sequences
        this._playPracticeSequence();
    }

    _stopPractice() {
        this.isPracticePlaying = false;
        
        // Clear all timeouts
        if (this.practiceTimeouts) {
            this.practiceTimeouts.forEach(t => clearTimeout(t));
            this.practiceTimeouts = [];
        }
        this._clearAllAudioTimeouts();

        // Cancel animation loop
        if (this.practiceRafId) {
            cancelAnimationFrame(this.practiceRafId);
            this.practiceRafId = null;
        }

        // Release all active synth notes
        if (this.synth) {
            this.synth.releaseAll();
        }

        // Update Play button styling to default
        if (this.practicePlayBtn) {
            this.practicePlayBtn.classList.remove("playing");
            const iconSpan = this.practicePlayBtn.querySelector(".btn-icon");
            const textSpan = this.practicePlayBtn.querySelector(".btn-text");
            if (iconSpan) iconSpan.textContent = "▶";
            if (textSpan) textSpan.textContent = "Play";
        }

        // Clear the canvas
        if (this.practiceCanvas && this.practiceCtx) {
            this.practiceCtx.clearRect(0, 0, this.practiceCanvas.width, this.practiceCanvas.height);
        }
        
        this.practiceDots = [];
        this.practiceActivePath = null;
        this.practicePlayedCount = 0;
    }

    _getPracticeRandomPath() {
        const possibleKeys = [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13];
        const randomKey = possibleKeys[Math.floor(Math.random() * possibleKeys.length)];
        
        const paths = {
            1: [1, 0],
            2: [2, 1, 0],
            3: [3, 2, 1, 0],
            4: [4, 5, 6, 7],
            5: [5, 6, 7],
            6: [6, 7],
            8: [8, 7],
            9: [9, 8, 7],
            10: [10, 9, 8, 7],
            11: [11, 12, 13, 14],
            12: [12, 13, 14],
            13: [13, 14]
        };
        
        return paths[randomKey];
    }

    _playPracticeSequence() {
        if (!this.isPracticePlaying) return;

        // Clear old dots and timeouts
        this.practiceDots = [];
        this.practiceTimeouts.forEach(t => clearTimeout(t));
        this.practiceTimeouts = [];

        // Select a random path to resolve to Do
        const activePath = this._getPracticeRandomPath();
        const runwayRow = activePath[activePath.length - 1];
        this.runwayRow = runwayRow; // Keep active key runway row updated
        
        // Save state for syllables drawing
        this.practiceActivePath = activePath;
        this.practicePlayedCount = 0;

        const now = Tone.now();
        if (this.synth) {
            this.synth.releaseAll();
        }

        // Calculate maximum duration of this sequence (t_max) for visual scaling
        const maxDuration = 2.75 + (activePath.length - 1) * 0.5;

        // 1. Play 3 Grounding Tonic notes (Do) in a row with white dots - always center tonic (row 7, i.e., this.activeKey.tonic)
        const centerTonicMidi = this.activeKey.tonic;
        const centerTonicNote = Tone.Midi(centerTonicMidi).toNote();
        
        const t1 = setTimeout(() => {
            if (this.synth && this.isPracticePlaying) {
                this.synth.triggerAttackRelease(centerTonicNote, "8n");
            }
        }, 0);
        
        const t2 = setTimeout(() => {
            if (this.synth && this.isPracticePlaying) {
                this.synth.triggerAttackRelease(centerTonicNote, "8n");
            }
        }, 400);
        
        const t3 = setTimeout(() => {
            if (this.synth && this.isPracticePlaying) {
                this.synth.triggerAttackRelease(centerTonicNote, "8n");
            }
        }, 800);
        
        this.practiceTimeouts.push(t1, t2, t3);
        
        // Visual: schedule the first 3 grounding dots on the center line (row 7)
        this._schedulePracticeDot(7, 0.0, true, maxDuration);
        this._schedulePracticeDot(7, 0.4, true, maxDuration);
        this._schedulePracticeDot(7, 0.8, true, maxDuration);

        // 2. Play first note of path (W_0) briefly at t = 1.35s (no dot)
        const w0Row = activePath[0];
        const w0Midi = this.activeKey.tonic + diatonicOffsets[w0Row];
        const w0Note = Tone.Midi(w0Midi).toNote();
        
        const tBrief = setTimeout(() => {
            if (this.synth && this.isPracticePlaying) {
                this.synth.triggerAttackRelease(w0Note, "4n");
            }
        }, 1350);
        this.practiceTimeouts.push(tBrief);

        // 3. Play the full resolution sequence beginning at t = 2.75s (after 1s delay, spaced by 0.5s)
        activePath.forEach((row, i) => {
            const noteMidi = this.activeKey.tonic + diatonicOffsets[row];
            const noteName = Tone.Midi(noteMidi).toNote();
            const playTimeOffset = 2.75 + i * 0.5;
            
            const tNote = setTimeout(() => {
                if (this.synth && this.isPracticePlaying) {
                    this.synth.triggerAttackRelease(noteName, "4n");
                }
            }, playTimeOffset * 1000);
            this.practiceTimeouts.push(tNote);
            
            this._schedulePracticeDot(row, playTimeOffset, row === runwayRow, maxDuration);

            // Schedule the syllable text index increment
            const textTimeout = setTimeout(() => {
                if (this.isPracticePlaying) {
                    this.practicePlayedCount = i + 1;
                }
            }, playTimeOffset * 1000);
            this.practiceTimeouts.push(textTimeout);
        });

        // 4. Schedule the next sequence to play after this one finishes
        // (Last note plays at 2.75s + (L - 1) * 0.5s. We pause 1.5s, so loop next at 4.25s + (L - 1) * 0.5s = 3.75s + L * 0.5s)
        const totalDuration = 3.75 + activePath.length * 0.5;
        const nextSequenceTimeout = setTimeout(() => {
            if (this.isPracticePlaying) {
                this._playPracticeSequence();
            }
        }, totalDuration * 1000);
        this.practiceTimeouts.push(nextSequenceTimeout);
    }

    _schedulePracticeDot(row, playTimeOffset, isTonic, maxDuration) {
        const dotTimeout = setTimeout(() => {
            if (!this.isPracticePlaying || !this.practiceCanvas) return;

            const padX = 30;
            const trackWidth = this.practiceCanvas.width - 2 * padX;
            
            // X position: linearly mapped to playTimeOffset / maxDuration to visually mirror the rhythm
            const x = padX + trackWidth * (playTimeOffset / maxDuration);

            // Y position: Row 7 (Do) on the center line. Higher notes above center, lower notes below
            const centerY = this.practiceCanvas.height / 2;
            const rowDiff = row - 7; // Always relative to center tonic row 7
            // 1 row = 7px offset. Multiply by -7 so higher notes are drawn above (lower Y)
            const y = centerY - rowDiff * 7;

            const color = isTonic ? "#ffffff" : rowColors[row] || "#a855f7";

            this.practiceDots.push({
                x: x,
                y: y,
                color: color,
                size: 7,
                label: rowSyllables[row],
                spawnTime: Date.now()
            });
        }, playTimeOffset * 1000);
        
        this.practiceTimeouts.push(dotTimeout);
    }

    _practiceLoop() {
        if (!this.isPracticePlaying) return;
        
        this._drawPractice();
        
        this.practiceRafId = requestAnimationFrame(() => this._practiceLoop());
    }

    _drawPractice() {
        if (!this.practiceCanvas || !this.practiceCtx) return;
        const ctx = this.practiceCtx;
        const w = this.practiceCanvas.width;
        const h = this.practiceCanvas.height;
        
        ctx.clearRect(0, 0, w, h);
        
        const centerY = h / 2;

        // 1. Draw horizontal center line (faint dashed line for Do)
        ctx.strokeStyle = "rgba(255, 255, 255, 0.15)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(30, centerY);
        ctx.lineTo(w - 30, centerY);
        ctx.stroke();
        ctx.setLineDash([]); // Reset line dash
        
        // 2. Draw label for Do line at left
        ctx.fillStyle = "rgba(255, 255, 255, 0.3)";
        ctx.font = "10px sans-serif";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText("Do Line", 10, centerY);
        
        // 3. Draw dots
        this.practiceDots.forEach(dot => {
            const age = Date.now() - dot.spawnTime;
            
            // Pop/scale animation on spawn
            let currentSize = dot.size;
            if (age < 300) {
                const progress = age / 300;
                currentSize = dot.size * (2 - progress);
            }
            
            // Draw outer glow
            ctx.save();
            ctx.shadowBlur = 10;
            ctx.shadowColor = dot.color;
            ctx.fillStyle = dot.color;
            ctx.beginPath();
            ctx.arc(dot.x, dot.y, currentSize, 0, 2 * Math.PI);
            ctx.fill();
            ctx.restore();
            
            // Draw a crisp white inner core for tonic or bright highlights
            if (dot.color === "#ffffff") {
                ctx.fillStyle = "#ffffff";
                ctx.beginPath();
                ctx.arc(dot.x, dot.y, currentSize * 0.5, 0, 2 * Math.PI);
                ctx.fill();
            }

            // Draw clean border ring
            ctx.strokeStyle = "rgba(255, 255, 255, 0.4)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(dot.x, dot.y, currentSize + 2, 0, 2 * Math.PI);
            ctx.stroke();

            // Draw large solfege label directly below the dot with a white background pill
            if (dot.label) {
                ctx.save();
                ctx.font = "bold 20px var(--font-header)";
                
                // Measure text width to size the pill dynamically
                const textMetrics = ctx.measureText(dot.label);
                const textWidth = textMetrics.width;
                const textHeight = 18; // approximate height for 20px font
                
                // Pill dimensions with comfortable padding
                const padX = 8;
                const padY = 4;
                const pillWidth = textWidth + 2 * padX;
                const pillHeight = textHeight + 2 * padY;
                
                const pillX = dot.x - pillWidth / 2;
                const pillY = dot.y + currentSize + 8; // positioned comfortably below the dot
                
                // 1. Draw the white background pill
                ctx.fillStyle = "#ffffff";
                
                // Add soft outer shadow to the pill for depth
                ctx.shadowBlur = 6;
                ctx.shadowColor = "rgba(0, 0, 0, 0.4)";
                ctx.shadowOffsetY = 2;
                
                ctx.beginPath();
                if (ctx.roundRect) {
                    ctx.roundRect(pillX, pillY, pillWidth, pillHeight, 6);
                } else {
                    ctx.rect(pillX, pillY, pillWidth, pillHeight);
                }
                ctx.fill();
                
                // 2. Draw the text inside the pill (no shadow, clean dark slate text for maximum readability)
                ctx.shadowBlur = 0;
                ctx.shadowOffsetY = 0;
                ctx.fillStyle = "#0f172a"; 
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText(dot.label, dot.x, pillY + pillHeight / 2 + 1); // +1 fine-tuning vertical alignment
                
                ctx.restore();
            }
        });
    }
}
