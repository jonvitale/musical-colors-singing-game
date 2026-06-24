/**
 * Vocal Classification System
 * Maps measured vocal range boundaries (MIDI notes) to traditional vocal classifications and subdivisions.
 */

// Voice types reference table (standard classical boundaries in MIDI note numbers)
const VOICE_TYPES = [
    {
        name: "Soprano",
        gender: "female",
        idealLow: 60, // C4
        idealHigh: 84, // C6
        subdivisions: [
            { name: "Coloratura Soprano", minHigh: 88, description: "Extremely agile, high head register." },
            { name: "Soprano", minHigh: 84, description: "Classic high female voice, bright timbre." },
            { name: "Mezzo-Soprano", minHigh: 80, description: "Warm mid-range female voice." }
        ]
    },
    {
        name: "Contralto / Alto",
        gender: "female",
        idealLow: 53, // F3
        idealHigh: 77, // F5
        subdivisions: [
            { name: "Mezzo-Contralto", minHigh: 79, description: "Bright contralto, crossing into mezzo territory." },
            { name: "Contralto", minHigh: 74, description: "Deep, rich, and rare lowest female voice type." },
            { name: "Alto", minHigh: 74, description: "Classic low female voice, strong chest register." }
        ]
    },
    {
        name: "Tenor",
        gender: "male",
        idealLow: 48, // C3
        idealHigh: 72, // C5
        subdivisions: [
            { name: "Countertenor / High Tenor", minHigh: 77, description: "Male voice singing comfortably in the falsetto range." },
            { name: "Leggiero Tenor", minHigh: 74, description: "Very light, agile male voice capable of high extensions." },
            { name: "Tenor", minHigh: 70, description: "Classic high male voice, warm and energetic." }
        ]
    },
    {
        name: "Baritone",
        gender: "male",
        idealLow: 41, // F2
        idealHigh: 67, // G4
        subdivisions: [
            { name: "Lyric Baritone", minHigh: 67, description: "Light, agile baritone voice with a bright top range." },
            { name: "Baritone", minHigh: 64, description: "Classic mid-range male voice, rich and versatile." },
            { name: "Bass-Baritone", minHigh: 62, description: "Dense baritone voice with solid low notes." }
        ]
    },
    {
        name: "Bass",
        gender: "male",
        idealLow: 40, // E2
        idealHigh: 64, // E4
        subdivisions: [
            { name: "Bass-Baritone", minHigh: 62, description: "Resonant upper-bass range." },
            { name: "Bass", minHigh: 60, description: "Classic low male voice, deep and resonant." },
            { name: "Basso Profondo / Deep Bass", minHigh: 57, description: "Extremely deep, dark, and powerful lowest male voice." }
        ]
    }
];

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/**
 * Convert MIDI note number to note name
 */
export function midiToNoteName(midi) {
    if (!midi || isNaN(midi)) return "--";
    const noteIndex = (midi % 12 + 12) % 12;
    const octave = Math.floor(midi / 12) - 1;
    return NOTE_NAMES[noteIndex] + octave;
}

/**
 * Classify a singer based on lowest and highest detected MIDI notes
 * Returns the matched vocal class name, subdivisions, description, and octaves span.
 */
export function classifySingerRange(lowMidi, highMidi) {
    if (!lowMidi || !highMidi || lowMidi >= highMidi) {
        return {
            className: "Voice Undetected",
            subdivision: "Unmeasured Range",
            description: "Complete the range test to discover your voice type.",
            octaves: 0
        };
    }

    const octaves = parseFloat(((highMidi - lowMidi) / 12).toFixed(2));
    
    // Find matching base voice type based on the overlap with standard ranges.
    // We calculate a distance/score for each standard voice type:
    // We score how close the measured low note is to the ideal low, 
    // and how close the measured high note is to the ideal high.
    let bestMatch = null;
    let lowestDistance = Infinity;

    for (const type of VOICE_TYPES) {
        // Distance calculation
        const lowDiff = Math.abs(lowMidi - type.idealLow);
        const highDiff = Math.abs(highMidi - type.idealHigh);
        
        // Give slightly higher weight to the low note (since the high note can be extended via falsetto/screaming)
        const totalDistance = (lowDiff * 1.5) + highDiff;

        if (totalDistance < lowestDistance) {
            lowestDistance = totalDistance;
            bestMatch = type;
        }
    }

    // Now refine match using subdivisions of the best matching voice type
    let matchedSubdivision = bestMatch.name;
    let matchedDescription = "Standard range.";

    // Sort subdivisions descending by their threshold to find the highest match
    const subdivisions = [...bestMatch.subdivisions].sort((a, b) => b.minHigh - a.minHigh);

    for (const sub of subdivisions) {
        if (highMidi >= sub.minHigh) {
            matchedSubdivision = sub.name;
            matchedDescription = sub.description;
            break;
        }
    }

    // Special low end adjustments
    if (bestMatch.name === "Bass" && lowMidi <= 36) { // C2 or lower
        matchedSubdivision = "Basso Profondo / Deep Bass";
        matchedDescription = "Incredibly deep, dark, and powerful low range.";
    }

    if (bestMatch.name === "Tenor" && highMidi >= 76) {
        matchedSubdivision = "High Tenor / Countertenor";
        matchedDescription = "Exceptional high extension, likely utilizing a well-developed head register.";
    }

    return {
        className: bestMatch.name,
        subdivision: matchedSubdivision,
        description: matchedDescription,
        octaves: octaves
    };
}
