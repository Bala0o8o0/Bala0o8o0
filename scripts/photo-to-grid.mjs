// Turns assets/photo.png into a 40x40 grid of brightness levels (0-4).
// Run this again only if you change the photo: npm run photo
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import config from "../profile.config.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, config.photo);
const OUT = path.join(ROOT, "data", "photo-grid.json");
const N = 40;

const { data } = await sharp(SRC)
  .removeAlpha()
  .resize(N, N, { fit: "cover" })
  .greyscale()
  .normalise()
  .raw()
  .toBuffer({ resolveWithObject: true });

// 0 = empty square, 4 = brightest square.
const levels = Array.from(data, (v) => {
  if (v < 40) return 0;
  if (v < 85) return 1;
  if (v < 130) return 2;
  if (v < 180) return 3;
  return 4;
});

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ size: N, levels }));
console.log(`Wrote ${OUT} (${N}x${N})`);

// Small text preview in the terminal.
for (let r = 0; r < N; r += 1) {
  let line = "";
  for (let c = 0; c < N; c += 1) line += " .:-=+"[levels[r * N + c]] + " ";
  console.log(line);
}
