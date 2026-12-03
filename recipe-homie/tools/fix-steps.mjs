/**
 * 一次性修语料：剥掉 OCR 残留标记、把「借做法」引用展开成真实步骤。
 *
 * 用法：
 *   node tools/fix-steps.mjs           修 data/recipes.processed.jsonl（先备份，再写回）
 *   node tools/fix-steps.mjs --check   只检查：数据是否已经干净（不写）
 *   node tools/fix-steps.mjs --dry     只打印会改什么（不写、不备份）
 *   node tools/fix-steps.mjs --file <路径>  指定文件（默认 data/recipes.processed.jsonl）
 *
 * 修完不需要重启宿主：RecipeBook 按 mtime 热重载，下一次查询就生效。
 */
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fixCorpus } from "../src/steps-fix.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const file = readArg("file", join(ROOT, "data", "recipes.processed.jsonl"));
const records = readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));

if (flag("check")) {
  const report = fixCorpus(records);
  const clean = report.tagged === 0 && report.whole === 0 && report.partial === 0;
  console.log(JSON.stringify({ file, clean, ...report }, null, 1));
  if (!clean) {
    console.log("✗ 语料还没修干净：跑 node tools/fix-steps.mjs");
    process.exitCode = 1;
  } else {
    console.log(`✔ 语料干净（${records.length} 道）`);
  }
} else if (flag("dry")) {
  const report = fixCorpus(records);
  console.log(JSON.stringify({ file, dryRun: true, ...report }, null, 1));
} else {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const backup = `${file}.bak-${stamp}-before-steps-fix`;
  copyFileSync(file, backup);
  const report = fixCorpus(records);
  writeFileSync(file, records.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
  console.log(JSON.stringify({ file, backup, records: records.length, ...report }, null, 1));
  const unresolved = report.unresolved.filter((u) => u.ref !== "此");
  if (unresolved.length) console.log(`注意：还有 ${unresolved.length} 条引用没展开（见 unresolved）`);
}
