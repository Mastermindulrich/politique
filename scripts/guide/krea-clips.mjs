// Turns the guide's made-up portraits into short "video call" clips with Seedance on Krea.
// Run by .github/workflows/guide-clips.yml (the key is the KREA_API_KEY secret, never in code).
// Each clip: a still camera, the person talking naturally on a phone video call.
import { mkdir, writeFile } from "node:fs/promises";

const KEY = process.env.KREA_API_KEY;
if (!KEY) throw new Error("KREA_API_KEY missing");
const MODEL = process.env.KREA_MODEL || "bytedance/seedance-2-fast";
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean);
const RAW = "https://raw.githubusercontent.com/Mastermindulrich/politique/main/public/guide";

const BASE =
  "Front camera of a smartphone during a video call. The camera stays perfectly still: no zoom, no pan, no camera movement. " +
  "The person keeps the same face, clothes and room as in the image. They talk naturally to the person on the other end, " +
  "small relaxed head movements, natural blinking, a warm smile now and then, subtle hand gesture at most. Realistic, natural light, no text, no music.";
const CLIPS = {
  "appel-moi": "A young man in an orange polo, chatting and smiling.",
  "appel-awa": "A young woman, friendly, chatting and nodding.",
  "groupe-aya": "A woman in a colourful headscarf, laughing softly while talking.",
  "groupe-yao": "A man in an orange polo, listening then answering.",
  "groupe-moussa": "An older man, calm, speaking thoughtfully.",
  "groupe-koffi": "A young man, cheerful, talking.",
  "groupe-mariam": "A young woman, attentive, nodding and talking.",
  "groupe-serge": "A man with glasses, explaining something calmly.",
};

const api = async (path, init = {}) => {
  const r = await fetch(`https://api.krea.ai${path}`, { ...init, headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  const text = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${path}: ${text.slice(0, 400)}`);
  return JSON.parse(text);
};

await mkdir("clips", { recursive: true });
const ids = Object.keys(CLIPS).filter((id) => !ONLY.length || ONLY.includes(id));
const jobs = [];
for (const id of ids) {
  const job = await api(`/generate/video/${MODEL}`, {
    method: "POST",
    body: JSON.stringify({ prompt: `${BASE} ${CLIPS[id]}`, start_image: `${RAW}/${id}.webp`, duration: 5, aspect_ratio: "9:16", resolution: "720p" }),
  });
  console.log(id, "job", job.job_id);
  jobs.push([id, job.job_id]);
}
const failed = [];
for (const [id, jobId] of jobs) {
  for (let i = 0; i < 180; i++) {
    const j = await api(`/jobs/${jobId}`);
    if (j.status === "completed") {
      const url = j.result?.urls?.[0];
      const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
      await writeFile(`clips/${id}.mp4`, buf);
      console.log(id, "done", buf.length);
      break;
    }
    if (j.status === "failed" || j.status === "cancelled") {
      console.log(id, j.status, JSON.stringify(j).slice(0, 400));
      failed.push(id);
      break;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}
if (failed.length === ids.length) process.exit(1);
