// Browser TTS, US English (docs/SPEC.md, "Audio" → "TTS"). Longman audio comes in a later milestone.

function pickVoice(preferred: string | null): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-") === "en-US");
  return voices.find((v) => v.name === preferred) ?? voices.find((v) => v.default) ?? voices[0];
}

export function speechAvailable(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function speak(text: string, voiceName: string | null = null): void {
  if (!speechAvailable() || text.trim() === "") return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US";
  const voice = pickVoice(voiceName);
  if (voice) u.voice = voice;
  synth.speak(u);
}

export function stopSpeaking(): void {
  if (speechAvailable()) window.speechSynthesis.cancel();
}
