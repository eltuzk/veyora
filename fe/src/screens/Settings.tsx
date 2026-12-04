// Settings (docs/SPEC.md, "Data model" → settings; "TTS" for the voice).
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { TEMPLATES } from "shared";
import type { SettingsDto, Template } from "shared";
import { api, errorText } from "../api.js";
import { type Errors, type Form, toForm, toPatch } from "../lib/settingsForm.js";
import { speak, speechAvailable, useUsVoices } from "../lib/speech.js";

const TEMPLATE_LABELS: Record<Template, string> = {
  basic: "Basic (nghĩa)",
  synonym: "Synonym",
  word_family: "Word family",
  typing: "Typing (gõ từ)",
  dictation: "Dictation (nghe, gõ)",
};

const TIME_ZONES: string[] = (() => {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [];
  }
})();

export function Settings({ settings }: { settings: SettingsDto }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<Form>(() => toForm(settings));
  const [errors, setErrors] = useState<Errors>({});
  const [saved, setSaved] = useState(false);
  const voices = useUsVoices();

  const save = useMutation({
    mutationFn: api.updateSettings,
    onSuccess: (next) => {
      qc.setQueryData(["settings"], next);
      void qc.invalidateQueries({ queryKey: ["counts"] });
      setForm(toForm(next));
      setSaved(true);
    },
  });

  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: e.target.value }));
  };
  const toggleTemplate = (t: Template) => {
    setSaved(false);
    setForm((f) => ({
      ...f,
      enabled_templates: f.enabled_templates.includes(t)
        ? f.enabled_templates.filter((x) => x !== t)
        : [...f.enabled_templates, t],
    }));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const result = toPatch(form);
    if ("errors" in result) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    save.mutate(result.patch);
  };

  const field = (key: keyof Form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <label className="field">
      <span>
        {label}
        {hint && <em className="muted small"> · {hint}</em>}
      </span>
      <input className="well" value={form[key] as string} onChange={set(key)} autoComplete="off" {...props} />
      {errors[key] && <small className="error">{errors[key]}</small>}
    </label>
  );

  return (
    <main className="page">
      <form className="surface settings" onSubmit={submit}>
        <div className="section-head">
          <h2>Settings</h2>
        </div>

        <h3>Ôn tập</h3>
        <div className="grid-2">
          {field("new_per_day", "Thẻ mới mỗi ngày", { inputMode: "numeric" })}
          {field("reviews_per_day", "Thẻ ôn tối đa mỗi ngày", { inputMode: "numeric" })}
          {field("desired_retention", "Desired retention", { inputMode: "decimal" }, "0.70–0.99, mặc định 0.9")}
          {field("max_interval", "Interval tối đa (ngày)", { inputMode: "numeric" })}
          {field("learn_steps", "Learning steps", {}, "vd 1m 10m")}
          {field("relearn_steps", "Relearning steps", {}, "vd 10m")}
          {field("leech_threshold", "Leech sau số lần quên", { inputMode: "numeric" })}
        </div>

        <h3>Ngày học</h3>
        <div className="grid-2">
          {field("rollover_hour", "Giờ sang ngày mới", { inputMode: "numeric" }, "0–23, mặc định 4")}
          <label className="field">
            <span>Múi giờ</span>
            {TIME_ZONES.length > 0 ? (
              <select className="well" value={form.timezone} onChange={set("timezone")}>
                {!TIME_ZONES.includes(form.timezone) && <option value={form.timezone}>{form.timezone}</option>}
                {TIME_ZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            ) : (
              <input className="well" value={form.timezone} onChange={set("timezone")} />
            )}
          </label>
        </div>

        <h3>Loại thẻ</h3>
        <p className="muted small">Tắt 1 loại thì note mới không sinh thẻ đó nữa. Thẻ đã có vẫn giữ; muốn bỏ thì suspend trong Browse.</p>
        <div className="checks">
          {TEMPLATES.map((t) => (
            <label key={t} className="check">
              <input type="checkbox" checked={form.enabled_templates.includes(t)} onChange={() => toggleTemplate(t)} />
              <span>{TEMPLATE_LABELS[t]}</span>
            </label>
          ))}
        </div>
        {errors.enabled_templates && <p className="error small">{errors.enabled_templates}</p>}

        <h3>Âm thanh</h3>
        <label className="field">
          <span>Giọng đọc (TTS, en-US)</span>
          <div className="inline-form">
            <select className="well" value={form.tts_voice} onChange={set("tts_voice")} disabled={!speechAvailable()}>
              <option value="">Mặc định của trình duyệt</option>
              {form.tts_voice !== "" && !voices.some((v) => v.name === form.tts_voice) && (
                <option value={form.tts_voice}>{form.tts_voice} (không có trên máy này)</option>
              )}
              {voices.map((v) => (
                <option key={v.voiceURI} value={v.name}>
                  {v.name}
                  {v.localService ? "" : " (online)"}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn"
              disabled={!speechAvailable()}
              onClick={() => speak("The storm gradually abated.", form.tts_voice || null)}
            >
              Nghe thử
            </button>
          </div>
        </label>

        <h3>Nhắc ôn</h3>
        {field("notify_times", "Giờ nhắc qua Telegram", {}, "vd 07:30 20:00; Telegram chưa nối")}

        <h3>FSRS</h3>
        <label className="field">
          <span>
            Weights (21 số) <em className="muted small"> · để trống = mặc định FSRS-6</em>
          </span>
          <textarea className="well mono" rows={3} value={form.fsrs_weights} onChange={set("fsrs_weights")} spellCheck={false} />
          {errors.fsrs_weights && <small className="error">{errors.fsrs_weights}</small>}
        </label>

        {save.isError && <p className="error">{errorText(save.error)}</p>}
        <div className="form-actions">
          {saved && <span className="ok">Đã lưu.</span>}
          <button
            type="button"
            className="btn"
            onClick={() => {
              setForm(toForm(settings));
              setErrors({});
            }}
          >
            Hoàn tác
          </button>
          <button className="btn primary" disabled={save.isPending}>
            {save.isPending ? "Đang lưu…" : "Lưu"}
          </button>
        </div>
      </form>
    </main>
  );
}
