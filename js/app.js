import { AudioEngine } from './audio.js?v=9';
import { classifySingerRange, midiToNoteName } from './classifier.js?v=9';
import { PlaneGame } from './planeGame.js?v=9';

// DOM Elements
const viewDashboard = document.getElementById("view-dashboard");
const viewRangeTester = document.getElementById("view-range-tester");
const viewPlaneGame = document.getElementById("view-plane-game");

const btnStartRangeGame = document.getElementById("btn-start-range-game");
const btnExitTest = document.getElementById("btn-exit-test");
const btnStartPlaneGame = document.getElementById("btn-start-plane-game");
const btnExitGame = document.getElementById("btn-exit-game");

// Dashboard Elements
const userDisplayName = document.getElementById("user-display-name");
const userVocalClass = document.getElementById("user-vocal-class");
const valLowNote = document.getElementById("val-low-note");
const valHighNote = document.getElementById("val-high-note");
const valPassaggioNote = document.getElementById("val-passaggio-note");
const valRangeOctaves = document.getElementById("val-range-octaves");
const keyboardTrack = document.getElementById("keyboard-track");
const avatarEmoji = document.getElementById("avatar-emoji");
const btnEditProfile = document.getElementById("btn-edit-profile");

// Range Tester Info/Control
const guideHeader = document.getElementById("guide-header");
const guideBody = document.getElementById("guide-body");
const btnRangeAction = document.getElementById("btn-range-action");
const btnRangeRetry = document.getElementById("btn-range-retry");
const btnRangeBack = document.getElementById("btn-range-back");

const dotStep1 = document.getElementById("dot-step-1");
const dotStep2 = document.getElementById("dot-step-2");
const dotStep3 = document.getElementById("dot-step-3");

// Live feedback elements
const liveFrequency = document.getElementById("live-frequency");
const liveNoteName = document.getElementById("live-note-name");
const vocalRegisterBadge = document.getElementById("vocal-register-badge");
const lblRegisterName = document.getElementById("lbl-register-name");
const volumeFill = document.getElementById("volume-fill");
const selectMic = document.getElementById("select-mic");
const micSelectorContainer = document.getElementById("mic-selector-container");
const diagVolumeNum = document.getElementById("diag-volume-num");

const canvasFft = document.getElementById("canvas-fft");
const canvasWaveform = document.getElementById("canvas-waveform");
const canvasPitchHistory = document.getElementById("canvas-pitch-history");

// Range Tracker Slider Elements
const nodeTrackerMin = document.getElementById("node-tracker-min");
const nodeTrackerMid = document.getElementById("node-tracker-mid");
const nodeTrackerMax = document.getElementById("node-tracker-max");
const trackerConnectingFill = document.getElementById("tracker-connecting-fill");
const trackerCurrentIndicator = document.getElementById("tracker-current-indicator");

// Modal Elements
const profileModal = document.getElementById("profile-modal");
const inputUserName = document.getElementById("input-user-name");
const btnCloseModal = document.getElementById("btn-close-modal");
const btnSaveProfile = document.getElementById("btn-save-profile");
const emojiBtns = document.querySelectorAll(".emoji-btn");

// Application State
let playerProfile = {
    name: "Guest Singer",
    emoji: "🎤",
    lowMidi: 38,        // D2 (Default: Lyric Baritone)
    highMidi: 67,       // G4 (Default: Lyric Baritone)
    passaggioMidi: 54   // F#3 (Default: Lyric Baritone passaggio)
};

// Range Test Temporary State
let testState = "idle"; // "idle", "step1-high", "step2-low-intro", "step2-low", "step3-results"
let testLowMidi = Infinity;
let testHighMidi = -Infinity;
let testPassaggioMidi = null;
let lastRegister = "unknown";

// Pitch History line chart state
let pitchHistoryList = [];
let pitchHistoryRafId = null;

// Sustain auto-lock state
let sustainStartTime = null;
let sustainNote = null;
let sustainMidiSum = 0;
let sustainMidiCount = 0;

// Range boundary constants (MIDI C2 to C6)
const MIDI_MIN = 36; // C2
const MIDI_MAX = 84; // C6
const MIDI_SPAN = MIDI_MAX - MIDI_MIN;

// Instantiate audio engine
const audio = new AudioEngine();
const planeGame = new PlaneGame(audio);

// Initialize application
function init() {
    loadProfile();
    renderDashboard();
    setupEventListeners();
}

/**
 * Load user profile from LocalStorage
 */
function loadProfile() {
    const saved = localStorage.getItem("aurasing_profile");
    if (saved) {
        try {
            const loaded = JSON.parse(saved);
            
            // If the user hasn't calibrated their voice yet (values are null),
            // fallback to the default Lyric Baritone register to avoid forcing a test.
            playerProfile = {
                name: loaded.name || "Guest Singer",
                emoji: loaded.emoji || "🎤",
                lowMidi: loaded.lowMidi || 38,
                highMidi: loaded.highMidi || 67,
                passaggioMidi: loaded.passaggioMidi || 54
            };
        } catch (e) {
            console.error("Failed to parse saved profile:", e);
        }
    }
}

/**
 * Save user profile to LocalStorage
 */
function saveProfile() {
    localStorage.setItem("aurasing_profile", JSON.stringify(playerProfile));
}

/**
 * Render Dashboard values based on current profile state
 */
function renderDashboard() {
    userDisplayName.textContent = playerProfile.name;
    avatarEmoji.textContent = playerProfile.emoji;

    // Run vocal range classifier
    const classification = classifySingerRange(playerProfile.lowMidi, playerProfile.highMidi);
    userVocalClass.textContent = classification.subdivision || classification.className;

    // Render individual stats
    valLowNote.textContent = playerProfile.lowMidi ? midiToNoteName(playerProfile.lowMidi) : "--";
    valHighNote.textContent = playerProfile.highMidi ? midiToNoteName(playerProfile.highMidi) : "--";
    valPassaggioNote.textContent = playerProfile.passaggioMidi ? midiToNoteName(playerProfile.passaggioMidi) : "None detected";
    valRangeOctaves.textContent = playerProfile.lowMidi && playerProfile.highMidi 
        ? `${classification.octaves} Octaves`
        : "--";

    // Draw keyboard preview track
    renderKeyboardPreview();
}

/**
 * Renders the small visual keyboard range span
 */
function renderKeyboardPreview() {
    keyboardTrack.innerHTML = "";
    if (!playerProfile.lowMidi || !playerProfile.highMidi) return;

    // Calculate percentages
    const leftPct = ((playerProfile.lowMidi - MIDI_MIN) / MIDI_SPAN) * 100;
    const widthPct = ((playerProfile.highMidi - playerProfile.lowMidi) / MIDI_SPAN) * 100;

    // Highlight block
    const highlight = document.createElement("div");
    highlight.className = "keyboard-key-highlight";
    highlight.style.left = `${Math.max(0, leftPct)}%`;
    highlight.style.width = `${Math.min(100, widthPct)}%`;
    keyboardTrack.appendChild(highlight);

    // Passaggio line marker
    if (playerProfile.passaggioMidi) {
        const passaggioPct = ((playerProfile.passaggioMidi - MIDI_MIN) / MIDI_SPAN) * 100;
        const passLine = document.createElement("div");
        passLine.className = "keyboard-break-line";
        passLine.style.left = `${passaggioPct}%`;
        passLine.title = `Vocal transition: ${midiToNoteName(playerProfile.passaggioMidi)}`;
        keyboardTrack.appendChild(passLine);
    }
}

/**
 * Map a MIDI value to a percentage across C2 to C6
 */
function getMidiPercent(midi) {
    const clamped = Math.max(MIDI_MIN, Math.min(MIDI_MAX, midi));
    return ((clamped - MIDI_MIN) / MIDI_SPAN) * 100;
}

/**
 * DOM and Audio Event Listener bindings
 */
function setupEventListeners() {
    // View switching
    btnStartRangeGame.addEventListener("click", () => {
        switchView("range-tester");
        startRangeTestFlow();
    });

    btnExitTest.addEventListener("click", () => {
        audio.stop();
        if (micSelectorContainer) {
            micSelectorContainer.style.display = "none";
        }
        if (btnRangeRetry) {
            btnRangeRetry.style.display = "none";
        }
        if (btnRangeBack) {
            btnRangeBack.style.display = "none";
        }
        testState = "idle";
        switchView("dashboard");
    });

    if (btnStartPlaneGame) {
        btnStartPlaneGame.addEventListener("click", () => {
            switchView("plane-game");
            planeGame.init(playerProfile);
        });
    }

    if (btnExitGame) {
        btnExitGame.addEventListener("click", () => {
            planeGame.exit();
            switchView("dashboard");
        });
    }

    // Profile customization modal
    btnEditProfile.addEventListener("click", () => {
        inputUserName.value = playerProfile.name;
        // Highlight active emoji
        emojiBtns.forEach(btn => {
            if (btn.textContent === playerProfile.emoji) {
                btn.classList.add("active");
            } else {
                btn.classList.remove("active");
            }
        });
        profileModal.classList.add("active");
    });

    btnCloseModal.addEventListener("click", () => {
        profileModal.classList.remove("active");
    });

    // Save profile changes
    btnSaveProfile.addEventListener("click", () => {
        const nameInput = inputUserName.value.trim();
        if (nameInput) {
            playerProfile.name = nameInput;
        }
        const activeEmojiBtn = document.querySelector(".emoji-btn.active");
        if (activeEmojiBtn) {
            playerProfile.emoji = activeEmojiBtn.textContent;
        }
        saveProfile();
        renderDashboard();
        profileModal.classList.remove("active");
    });

    // Emoji button pickers
    emojiBtns.forEach(btn => {
        btn.addEventListener("click", () => {
            emojiBtns.forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
        });
    });

    // Range Test button action handler
    btnRangeAction.addEventListener("click", () => {
        handleRangeActionStep();
    });

    if (btnRangeRetry) {
        btnRangeRetry.addEventListener("click", () => {
            handleRangeResetCurrentStep();
        });
    }

    if (btnRangeBack) {
        btnRangeBack.addEventListener("click", () => {
            handleRangeBackStep();
        });
    }

    // 1. Audio Engine - Pitch change event handler
    audio.onPitch((hz, noteName, cents) => {
        if (hz === 0) {
            liveFrequency.textContent = "-- Hz";
            liveNoteName.textContent = "--";
            trackerCurrentIndicator.style.display = "none";
            
            // Push null to history buffer to show silent gap
            pitchHistoryList.push(null);
            if (pitchHistoryList.length > 150) {
                pitchHistoryList.shift();
            }
            
            resetSustainTimer();
            return;
        }

        // Real-time signal lock indicator
        const badgeDot = document.querySelector("#vocal-register-badge .badge-dot");
        if (badgeDot) {
            badgeDot.style.backgroundColor = "var(--cyan)";
            badgeDot.style.boxShadow = "0 0 10px var(--cyan)";
        }

        // Active note info update
        liveFrequency.textContent = `${hz.toFixed(1)} Hz`;
        liveNoteName.textContent = noteName;

        // Current pitch tracker node position
        const currentMidi = audio.currentMidi;
        const currentPct = getMidiPercent(currentMidi);
        trackerCurrentIndicator.style.display = "block";
        trackerCurrentIndicator.style.left = `${currentPct}%`;

        // Push to history
        pitchHistoryList.push(currentMidi);
        if (pitchHistoryList.length > 150) {
            pitchHistoryList.shift();
        }

        // Show reset/retry button after initial attempt (pitch detected)
        if (testState === "step1-high") {
            if (btnRangeRetry && btnRangeRetry.style.display === "none") {
                btnRangeRetry.style.display = "inline-block";
                btnRangeRetry.textContent = "Reset High Sweep";
            }
        } else if (testState === "step2-low") {
            if (btnRangeRetry && btnRangeRetry.style.display === "none") {
                btnRangeRetry.style.display = "inline-block";
                btnRangeRetry.textContent = "Reset Low Sweep";
            }
        }

        // Sustain Auto-Lock Logic
        if (testState === "step1-high" || testState === "step2-low") {
            if (sustainNote === null) {
                sustainNote = currentMidi;
                sustainStartTime = Date.now();
                sustainMidiSum = currentMidi;
                sustainMidiCount = 1;
            } else if (Math.abs(currentMidi - sustainNote) <= 0.8) {
                // Stabilized note
                sustainMidiSum += currentMidi;
                sustainMidiCount++;
                
                const elapsed = Date.now() - sustainStartTime;
                const progressPct = Math.min(100, (elapsed / 1000) * 100);
                
                // Show and update sustain bar
                const sustainContainer = document.getElementById("sustain-container");
                const sustainBarFill = document.getElementById("sustain-bar-fill");
                const sustainPct = document.getElementById("sustain-pct");
                
                if (sustainContainer) {
                    sustainContainer.style.opacity = "1";
                }
                if (sustainBarFill) {
                    sustainBarFill.style.width = `${progressPct}%`;
                }
                if (sustainPct) {
                    sustainPct.textContent = `${Math.round(progressPct)}%`;
                }
                
                if (elapsed >= 1000) {
                    // Lock note automatically!
                    const lockedMidi = Math.round(sustainMidiSum / sustainMidiCount);
                    autoLockSustainedNote(lockedMidi);
                }
            } else {
                // Pitch shifted, reset sustain start note
                sustainNote = currentMidi;
                sustainStartTime = Date.now();
                sustainMidiSum = currentMidi;
                sustainMidiCount = 1;
            }
        }
    });

    // 2. Audio Engine - Register shift detection
    audio.onRegister((register) => {
        lblRegisterName.textContent = register === "chest" 
            ? "Chest Voice" 
            : register === "head" 
                ? "Head Voice / Falsetto" 
                : "No Voice Detected";

        // Remove old classes
        vocalRegisterBadge.classList.remove("chest", "head");
        
        if (register === "chest") {
            vocalRegisterBadge.classList.add("chest");
            lastRegister = "chest";
        } else if (register === "head") {
            vocalRegisterBadge.classList.add("head");
            
            // If we just transitioned from chest to head during the upward sweep, log this pitch transition note!
            if (testState === "step1-high" && lastRegister === "chest" && !testPassaggioMidi) {
                testPassaggioMidi = audio.currentMidi;
                flashGuideNotification(`Vocal register break: ${midiToNoteName(testPassaggioMidi)}`);
            }
            lastRegister = "head";
        }
    });

    // 3. Audio Engine - Volume (RMS dB) meter update
    audio.onVolume((volume) => {
        volumeFill.style.width = `${volume}%`;

        if (diagVolumeNum) {
            diagVolumeNum.textContent = volume.toFixed(2);
        }

        // Diagnostic feedback: light up status dots in real time when any sound is captured
        const systemDot = document.querySelector(".system-status .status-dot");
        const systemLabel = document.querySelector(".system-status .status-label");
        const badgeDot = document.querySelector("#vocal-register-badge .badge-dot");

        if (volume >= audio.minVolumeThreshold) {
            // Volume heard above background noise
            systemDot.style.backgroundColor = "var(--green)";
            systemDot.style.boxShadow = "0 0 10px var(--green)";
            systemLabel.textContent = "Mic Active: Hearing Sound";

            if (audio.currentHz === 0) {
                lblRegisterName.textContent = "Hearing audio... locking pitch";
                if (badgeDot) {
                    badgeDot.style.backgroundColor = "var(--green)";
                    badgeDot.style.boxShadow = "0 0 10px var(--green)";
                }
            }
        } else {
            // Silent/Quiet
            systemDot.style.backgroundColor = "";
            systemDot.style.boxShadow = "";
            systemLabel.textContent = "Local Engine Active (Silent)";

            if (audio.currentHz === 0) {
                lblRegisterName.textContent = "No Audio detected";
                if (badgeDot) {
                    badgeDot.style.backgroundColor = "";
                    badgeDot.style.boxShadow = "";
                }
            }
        }
    });

    // 4. Custom pitch break event listener (Vocal cracks)
    window.addEventListener("vocal-break", (e) => {
        const breakMidi = e.detail.midi;
        const breakName = e.detail.noteName;
        
        // If we are in the upward sweep, register this as our vocal break (Passaggio)
        if (testState === "step2-high") {
            testPassaggioMidi = breakMidi;
            flashGuideNotification(`Vocal Crack/Break registered at: ${breakName}`);
        }
    });

    // 5. Mic selector dropdown change
    if (selectMic) {
        selectMic.addEventListener("change", async (e) => {
            audio.selectedDeviceId = e.target.value;
            localStorage.setItem("aurasing_device_id", e.target.value);
            if (audio.isPlaying) {
                // Stop and restart to apply new device ID
                audio.stop();
                await audio.start();
                audio.drawVisuals(canvasFft, canvasWaveform);
            }
        });
    }
}

/**
 * Flash a brief message inside the instruction card when a break occurs
 */
function flashGuideNotification(message) {
    const notification = document.createElement("div");
    notification.style.color = "var(--purple)";
    notification.style.fontWeight = "bold";
    notification.style.fontSize = "0.82rem";
    notification.style.marginTop = "0.5rem";
    notification.style.animation = "slideUp 0.3s ease-out";
    notification.textContent = `⚡ ${message}`;
    
    // Clear old notices
    const old = guideBody.parentNode.querySelector(".vocal-break-alert");
    if (old) old.remove();

    notification.className = "vocal-break-alert";
    guideBody.parentNode.insertBefore(notification, btnRangeAction.parentNode);
}

/**
 * Handle view panel switching
 */
function switchView(viewName) {
    viewDashboard.classList.remove("active");
    viewRangeTester.classList.remove("active");
    if (viewPlaneGame) viewPlaneGame.classList.remove("active");

    if (viewName === "dashboard") {
        viewDashboard.classList.add("active");
    } else if (viewName === "range-tester") {
        viewRangeTester.classList.add("active");
    } else if (viewName === "plane-game") {
        if (viewPlaneGame) viewPlaneGame.classList.add("active");
    }
}

/**
 * Set up clean visual variables when commencing a Range Test
 */
function startRangeTestFlow() {
    testState = "step1-high";
    
    // Reset range tracking states
    testLowMidi = Infinity;
    testHighMidi = -Infinity;
    testPassaggioMidi = null;
    lastRegister = "unknown";

    if (btnRangeRetry) {
        btnRangeRetry.style.display = "none";
    }
    if (btnRangeBack) {
        btnRangeBack.style.display = "none";
    }

    // Reset indicator elements
    nodeTrackerMin.style.display = "none";
    nodeTrackerMid.style.display = "none";
    nodeTrackerMax.style.display = "none";
    trackerConnectingFill.style.width = "0%";
    
    // Clear break alerts
    const alert = document.querySelector(".vocal-break-alert");
    if (alert) alert.remove();

    if (micSelectorContainer) {
        micSelectorContainer.style.display = "none";
    }

    resetSustainTimer();

    // Reset step dots
    dotStep1.className = "step-dot active";
    dotStep2.className = "step-dot";
    dotStep3.className = "step-dot";
    
    // Highlight lines
    document.querySelectorAll(".step-line").forEach(l => l.classList.remove("active"));

    // Set instructions
    guideHeader.textContent = "Let's begin";
    guideBody.textContent = "We will test your vocal range by first finding your high note, then finding your low note. To get started, click the button below to enable your microphone.";
    btnRangeAction.textContent = "Enable Microphone";
    btnRangeAction.className = "primary-action-btn";
    btnRangeAction.style.display = "inline-block";
}

/**
 * Step controller state transitions
 */
async function handleRangeActionStep() {
    // Stage 1: Microphone Initialization
    if (testState === "step1-high" && !audio.isPlaying) {
        btnRangeAction.textContent = "Connecting...";
        btnRangeAction.disabled = true;
        
        try {
            await audio.start();
            audio.drawVisuals(canvasFft, canvasWaveform);
            startPitchHistoryLoop();
            
            btnRangeAction.disabled = true;
            btnRangeAction.textContent = "Listening for High Note...";
            btnRangeAction.style.display = "none";
            guideHeader.textContent = "Sweep Upwards";
            guideBody.textContent = "Start singing at a comfortable middle pitch, sweep your voice upwards as high as you comfortably can, and sustain your highest note for 1 second to lock it in.";

            if (btnRangeRetry) {
                btnRangeRetry.style.display = "none";
            }
            if (btnRangeBack) {
                btnRangeBack.style.display = "none";
            }

            // Show mic selector container
            if (micSelectorContainer) {
                micSelectorContainer.style.display = "block";
            }

            // Populate devices dropdown
            const devices = await audio.getAudioInputDevices();
            if (selectMic) {
                selectMic.innerHTML = "";
                
                let activeId = audio.selectedDeviceId;
                if (!activeId) {
                    const internalMic = devices.find(d => d.label.toLowerCase().includes("internal"));
                    if (internalMic) {
                        activeId = internalMic.deviceId;
                        audio.selectedDeviceId = activeId;
                        
                        audio.stop();
                        await audio.start();
                        audio.drawVisuals(canvasFft, canvasWaveform);
                        startPitchHistoryLoop();
                    }
                }

                devices.forEach(device => {
                    const option = document.createElement("option");
                    option.value = device.deviceId;
                    option.textContent = device.label;
                    if (activeId === device.deviceId) {
                        option.selected = true;
                    }
                    selectMic.appendChild(option);
                });
                if (devices.length === 0) {
                    const option = document.createElement("option");
                    option.textContent = "No input devices found";
                    selectMic.appendChild(option);
                }
            }
        } catch (e) {
            btnRangeAction.disabled = false;
            btnRangeAction.textContent = "Retry Connection";
            btnRangeAction.style.display = "inline-block";
            guideBody.textContent = "Error: Access to the microphone was denied. Please allow microphone permissions in your browser and click retry.";
        }
        return;
    }

    // Stage 2.5: Microphone start for low sweep
    if (testState === "step2-low-intro") {
        btnRangeAction.textContent = "Connecting...";
        btnRangeAction.disabled = true;
        
        try {
            await audio.start();
            audio.drawVisuals(canvasFft, canvasWaveform);
            startPitchHistoryLoop();
            
            testState = "step2-low";
            btnRangeAction.disabled = true;
            btnRangeAction.textContent = "Listening for Low Note...";
            btnRangeAction.style.display = "none";
            guideHeader.textContent = "Sweep Downwards";
            guideBody.textContent = "Start singing at a comfortable middle pitch, slide your voice downward to your lowest chest note, and sustain it for 1 second to lock it in.";

            if (btnRangeBack) {
                btnRangeBack.style.display = "inline-block";
                btnRangeBack.textContent = "Retry High Sweep";
            }
            if (btnRangeRetry) {
                btnRangeRetry.style.display = "none";
            }
        } catch (e) {
            btnRangeAction.disabled = false;
            btnRangeAction.textContent = "Retry Connection";
            btnRangeAction.style.display = "inline-block";
            guideBody.textContent = "Error: Access to the microphone was denied. Please allow microphone permissions in your browser and click retry.";
        }
        return;
    }

    // Stage 2: Manual override lock for high note
    if (testState === "step1-high") {
        let lockedMidi = audio.currentMidi;
        if (!lockedMidi || lockedMidi === Infinity || lockedMidi === -Infinity) {
            lockedMidi = 72; // Fallback: C5
        }
        autoLockSustainedNote(lockedMidi);
        return;
    }

    // Stage 3: Manual override lock for low note
    if (testState === "step2-low") {
        let lockedMidi = audio.currentMidi;
        if (!lockedMidi || lockedMidi === Infinity || lockedMidi === -Infinity) {
            lockedMidi = 48; // Fallback: C3
        }
        autoLockSustainedNote(lockedMidi);
        return;
    }

    // Stage 4: Save to profile and exit
    if (testState === "step3-results") {
        playerProfile.lowMidi = testLowMidi;
        playerProfile.highMidi = testHighMidi;
        playerProfile.passaggioMidi = testPassaggioMidi;
        
        saveProfile();
        renderDashboard();
        
        if (btnRangeBack) btnRangeBack.style.display = "none";
        if (btnRangeRetry) btnRangeRetry.style.display = "none";
        testState = "idle";
        switchView("dashboard");
    }
}

async function handleRangeBackStep() {
    if (testState === "step2-low" || testState === "step2-low-intro") {
        // Go back to step 1 (High Sweep)
        try {
            if (!audio.isPlaying) {
                await audio.start();
                audio.drawVisuals(canvasFft, canvasWaveform);
                startPitchHistoryLoop();
            }
        } catch (e) {
            console.error("Mic failed to start on going back to high:", e);
        }

        testState = "step1-high";
        testHighMidi = -Infinity;
        testPassaggioMidi = null;

        // Reset Max tracker element
        nodeTrackerMax.style.display = "none";
        trackerConnectingFill.style.width = "0%";

        // Step Dots
        dotStep1.className = "step-dot active";
        dotStep2.className = "step-dot";
        document.querySelectorAll(".step-line")[0].classList.remove("active");

        // Reset sustain timer
        resetSustainTimer();

        // Labels
        guideHeader.textContent = "Sweep Upwards";
        guideBody.textContent = "Start singing at a comfortable middle pitch, sweep your voice upwards as high as you comfortably can, and sustain your highest note for 1 second to lock it in.";
        btnRangeAction.textContent = "Listening for High Note...";
        btnRangeAction.disabled = true;
        btnRangeAction.style.display = "none";
        
        if (btnRangeBack) btnRangeBack.style.display = "none";
        if (btnRangeRetry) {
            btnRangeRetry.style.display = "none";
        }
    }
    else if (testState === "step3-results") {
        // Go back to step 2 (Low Sweep Intro)
        audio.stop();
        if (micSelectorContainer) {
            micSelectorContainer.style.display = "none";
        }

        testState = "step2-low-intro";
        testLowMidi = Infinity;

        // Reset Min tracker element
        nodeTrackerMin.style.display = "none";
        trackerConnectingFill.style.width = "0%"; // clear connecting bar

        // Step Dots
        dotStep2.className = "step-dot active";
        dotStep3.className = "step-dot";
        document.querySelectorAll(".step-line")[1].classList.remove("active");

        // Reset sustain timer
        resetSustainTimer();

        // Labels
        guideHeader.textContent = "Sweep Downwards";
        guideBody.textContent = "Your high note is locked! Next, we will find your lowest chest note. To start, click the button below to enable the microphone, then start singing at a comfortable middle pitch, sweep your voice downward as low as you comfortably can, and sustain your lowest note for 1 second to lock it in.";
        btnRangeAction.textContent = "Start Low Sweep";
        btnRangeAction.disabled = false;
        btnRangeAction.style.display = "inline-block";
        
        if (btnRangeBack) {
            btnRangeBack.style.display = "inline-block";
            btnRangeBack.textContent = "Retry High Sweep";
        }
        if (btnRangeRetry) {
            btnRangeRetry.style.display = "none";
        }
    }
}

function handleRangeResetCurrentStep() {
    if (testState === "step1-high") {
        // Reset High Sweep
        testHighMidi = -Infinity;
        testPassaggioMidi = null;
        nodeTrackerMax.style.display = "none";
        trackerConnectingFill.style.width = "0%";
        
        resetSustainTimer();
        if (btnRangeRetry) btnRangeRetry.style.display = "none";
    }
    else if (testState === "step2-low") {
        // Reset Low Sweep
        testLowMidi = Infinity;
        nodeTrackerMin.style.display = "none";
        trackerConnectingFill.style.width = "0%";
        
        resetSustainTimer();
        if (btnRangeRetry) btnRangeRetry.style.display = "none";
    }
}

function resetSustainTimer() {
    sustainStartTime = null;
    sustainNote = null;
    sustainMidiSum = 0;
    sustainMidiCount = 0;
    
    // Hide sustain indicator
    const sustainContainer = document.getElementById("sustain-container");
    const sustainBarFill = document.getElementById("sustain-bar-fill");
    const sustainPct = document.getElementById("sustain-pct");
    if (sustainContainer) {
        sustainContainer.style.opacity = "0";
    }
    if (sustainBarFill) {
        sustainBarFill.style.width = "0%";
    }
    if (sustainPct) {
        sustainPct.textContent = "0%";
    }
}

function playLockConfirmSound() {
    try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        
        // Play a nice upward chime: e.g. 523Hz (C5) followed by 659Hz (E5)
        osc.frequency.setValueAtTime(523.25, audioCtx.currentTime);
        osc.frequency.setValueAtTime(659.25, audioCtx.currentTime + 0.1);
        
        gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.25);
        
        osc.start();
        osc.stop(audioCtx.currentTime + 0.25);
    } catch (e) {
        console.error("Lock sound failed:", e);
    }
}

function autoLockSustainedNote(lockedMidi) {
    playLockConfirmSound();
    
    if (testState === "step1-high") {
        testHighMidi = lockedMidi;
        
        // Transition to Step 2 Intro (Stop collecting and show button)
        testState = "step2-low-intro";
        audio.stop();
        if (micSelectorContainer) {
            micSelectorContainer.style.display = "none";
        }
        resetSustainTimer();
        
        // UI Updates
        dotStep1.className = "step-dot completed";
        dotStep2.className = "step-dot active";
        document.querySelectorAll(".step-line")[0].classList.add("active");
        
        guideHeader.textContent = "Sweep Downwards";
        guideBody.textContent = "Your high note is locked! Next, we will find your lowest chest note. To start, click the button below to enable the microphone, then start singing at a comfortable middle pitch, sweep your voice downward as low as you comfortably can, and sustain your lowest note for 1 second to lock it in.";
        
        // Update range slider max node
        const maxPct = getMidiPercent(testHighMidi);
        nodeTrackerMax.style.left = `${maxPct}%`;
        nodeTrackerMax.textContent = midiToNoteName(testHighMidi);
        nodeTrackerMax.style.display = "block";
        
        // Update action row buttons
        btnRangeAction.textContent = "Start Low Sweep";
        btnRangeAction.disabled = false;
        btnRangeAction.style.display = "inline-block";
        
        if (btnRangeBack) {
            btnRangeBack.style.display = "inline-block";
            btnRangeBack.textContent = "Retry High Sweep";
        }
        if (btnRangeRetry) {
            btnRangeRetry.style.display = "none";
        }
    }
    else if (testState === "step2-low") {
        testLowMidi = lockedMidi;
        
        // Stop recording
        audio.stop();
        if (micSelectorContainer) {
            micSelectorContainer.style.display = "none";
        }
        
        testState = "step3-results";
        resetSustainTimer();
        
        // UI Updates
        dotStep2.className = "step-dot completed";
        dotStep3.className = "step-dot active";
        document.querySelectorAll(".step-line")[1].classList.add("active");
        
        // Update range slider min node
        const minPct = getMidiPercent(testLowMidi);
        nodeTrackerMin.style.left = `${minPct}%`;
        nodeTrackerMin.textContent = midiToNoteName(testLowMidi);
        nodeTrackerMin.style.display = "block";
        
        // Draw connecting bar fill from low to high
        const startPct = getMidiPercent(testLowMidi);
        const widthPct = getMidiPercent(testHighMidi) - startPct;
        trackerConnectingFill.style.left = `${startPct}%`;
        trackerConnectingFill.style.width = `${Math.max(0, widthPct)}%`;
        
        showRangeResults();
    }
}

function showRangeResults() {
    const classification = classifySingerRange(testLowMidi, testHighMidi);
    
    guideHeader.textContent = "Range Test Complete!";
    guideBody.innerHTML = `
        <p style="margin-bottom:0.75rem;">Here is your vocal analysis summary:</p>
        <div style="background:rgba(255,255,255,0.03); border:1px solid var(--border-color); border-radius:8px; padding:1rem; margin-bottom:1rem;">
            <p style="font-size:1.15rem; font-weight:700; color:var(--cyan); margin-bottom:0.25rem;">${classification.subdivision}</p>
            <p style="font-size:0.82rem; color:var(--text-muted); line-height:1.4; margin-bottom:0.75rem;">${classification.description}</p>
            <p style="font-size:0.88rem; font-weight:500;">
                Span: <span style="font-family:var(--font-code); color:var(--pink);">${midiToNoteName(testLowMidi)}</span> to 
                <span style="font-family:var(--font-code); color:var(--pink);">${midiToNoteName(testHighMidi)}</span> 
                (${classification.octaves} octaves)
            </p>
            ${testPassaggioMidi ? `<p style="font-size:0.85rem; margin-top:0.4rem; color:var(--purple);">Passaggio point detected at: <strong>${midiToNoteName(testPassaggioMidi)}</strong></p>` : ''}
        </div>
        <p style="font-size:0.82rem; color:var(--text-muted);">Click "Save & Finish" to update your profile card on the homescreen dashboard.</p>
    `;
    btnRangeAction.textContent = "Save & Finish";
    btnRangeAction.disabled = false;
    btnRangeAction.style.display = "inline-block";
    
    if (btnRangeBack) {
        btnRangeBack.style.display = "inline-block";
        btnRangeBack.textContent = "Retry Low Sweep";
    }
    if (btnRangeRetry) {
        btnRangeRetry.style.display = "none";
    }
}

function startPitchHistoryLoop() {
    if (pitchHistoryRafId) {
        cancelAnimationFrame(pitchHistoryRafId);
    }
    pitchHistoryList = new Array(150).fill(null);
    
    function loop() {
        if (!audio.isPlaying || testState === "idle" || testState === "step3-results") {
            pitchHistoryRafId = null;
            return;
        }
        drawPitchHistory();
        pitchHistoryRafId = requestAnimationFrame(loop);
    }
    pitchHistoryRafId = requestAnimationFrame(loop);
}

function drawPitchHistory() {
    const canvas = canvasPitchHistory || document.getElementById("canvas-pitch-history");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    
    const w = canvas.width;
    const h = canvas.height;
    
    // Clear canvas
    ctx.fillStyle = "#070910";
    ctx.fillRect(0, 0, w, h);
    
    // Draw horizontal octave grid lines
    const minMidi = 36; // C2
    const maxMidi = 96; // C7
    const range = maxMidi - minMidi;
    
    ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.fillStyle = "rgba(255, 255, 255, 0.3)";
    ctx.font = "10px var(--font-code)";
    ctx.textBaseline = "middle";
    
    const octaves = [
        { midi: 36, name: "C2 (65Hz)" },
        { midi: 48, name: "C3 (131Hz)" },
        { midi: 60, name: "C4 (262Hz)" },
        { midi: 72, name: "C5 (523Hz)" },
        { midi: 84, name: "C6 (1047Hz)" },
        { midi: 96, name: "C7 (2093Hz)" }
    ];
    
    octaves.forEach(oct => {
        const y = h - ((oct.midi - minMidi) / range) * h;
        // Dotted grid line
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
        
        // Label
        ctx.setLineDash([]); // disable dash for text
        ctx.fillText(oct.name, 8, y);
        ctx.setLineDash([4, 4]); // restore dash
    });
    
    ctx.setLineDash([]); // reset dash for the main line
    
    // Draw locked note horizontal lines if set
    if (testHighMidi && testHighMidi !== -Infinity) {
        const y = h - ((testHighMidi - minMidi) / range) * h;
        ctx.strokeStyle = "rgba(168, 85, 247, 0.4)"; // Purple for High Note
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
        
        ctx.fillStyle = "var(--purple)";
        ctx.fillText(`High: ${midiToNoteName(testHighMidi)}`, w - 80, y - 8);
    }
    
    if (testLowMidi && testLowMidi !== Infinity) {
        const y = h - ((testLowMidi - minMidi) / range) * h;
        ctx.strokeStyle = "rgba(236, 72, 153, 0.4)"; // Pink for Low Note
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
        
        ctx.fillStyle = "var(--pink)";
        ctx.fillText(`Low: ${midiToNoteName(testLowMidi)}`, w - 80, y + 8);
    }
    
    // Draw pitch line
    if (pitchHistoryList.length === 0) return;
    
    ctx.strokeStyle = "var(--cyan)";
    ctx.lineWidth = 3;
    ctx.shadowColor = "rgba(6, 182, 212, 0.4)";
    ctx.shadowBlur = 8;
    ctx.beginPath();
    
    let drawing = false;
    for (let i = 0; i < pitchHistoryList.length; i++) {
        const midi = pitchHistoryList[i];
        const x = (i / (pitchHistoryList.length - 1)) * w;
        
        if (midi !== null && midi >= minMidi && midi <= maxMidi) {
            const y = h - ((midi - minMidi) / range) * h;
            if (!drawing) {
                ctx.moveTo(x, y);
                drawing = true;
            } else {
                ctx.lineTo(x, y);
            }
        } else {
            drawing = false;
        }
    }
    ctx.stroke();
    ctx.shadowBlur = 0; // reset shadow
    
    // Draw current pitch node if active
    const lastMidi = pitchHistoryList[pitchHistoryList.length - 1];
    if (lastMidi !== null && lastMidi >= minMidi && lastMidi <= maxMidi) {
        const x = w;
        const y = h - ((lastMidi - minMidi) / range) * h;
        
        ctx.fillStyle = "white";
        ctx.strokeStyle = "var(--cyan)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x - 4, y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
    }
}

// Start app
window.addEventListener("DOMContentLoaded", init);
