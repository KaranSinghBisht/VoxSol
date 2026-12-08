/**
 * How much the voice feature sends and takes. Shared by the browser and the
 * server: no server-only import here. The two caps the spend guard prices
 * (seconds heard, characters spoken) must equal its compiled rules in
 * @voxsol/db; server/test/limits.test.ts compares them.
 */

/** Recordings are 16 kHz mono 16-bit PCM in a WAV file, the rate Sarvam says works best. */
export const SAMPLE_RATE = 16_000;
export const BYTES_PER_SAMPLE = 2;
/** A WAV header with exactly the three chunks the browser writes: RIFF, fmt and data. */
export const WAV_HEADER_BYTES = 44;

/** The hard cap on one recording. A spoken command takes a few seconds; Sarvam's REST takes 30. */
export const MAX_RECORDING_SECONDS = 15;
/** Shorter than this is a tap, not a command: nothing is sent. */
export const MIN_RECORDING_MS = 400;

/** The largest WAV the server takes: the header and 15 seconds of samples. */
export const MAX_WAV_BYTES =
  WAV_HEADER_BYTES + MAX_RECORDING_SECONDS * SAMPLE_RATE * BYTES_PER_SAMPLE;
/** The same, as base64 in the JSON body. */
export const MAX_AUDIO_BASE64_LENGTH = Math.ceil(MAX_WAV_BYTES / 3) * 4;
/** The transcribe route's body cap: the audio and a little JSON around it. */
export const MAX_TRANSCRIBE_BODY_BYTES = MAX_AUDIO_BASE64_LENGTH + 1024;

/**
 * The longest transcript taken back from the provider: the parser's own
 * limit (MAX_COMMAND_LENGTH in @voxsol/commands). Longer is refused, never cut.
 */
export const MAX_TRANSCRIPT_LENGTH = 500;

/** The longest sentence spoken in one call, in characters (Sarvam takes 2,500). */
export const MAX_SPEECH_LENGTH = 600;
/** The largest audio taken back for one spoken preview: about two minutes of MP3. */
export const MAX_SPOKEN_AUDIO_BYTES = 1_500_000;
