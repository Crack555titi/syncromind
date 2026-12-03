// Batería de pruebas completa de SyncroMind. Sin IA. Omite los pasos que aún no aplican.
// Uso: node scripts/test-all.mjs
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const root = join(import.meta.dirname, "..");
const tauri = join(root, "src-tauri");
const localCargo = join(homedir(), ".cargo", "bin", process.platform === "win32" ? "cargo.exe" : "cargo");
const has = (cmd) => spawnSync(cmd, ["--version"], { shell: true, stdio: "ignore" }).status === 0;
const cargo = has("cargo") ? "cargo" : existsSync(localCargo) ? `"${localCargo}"` : null;
const pkg = existsSync(join(root, "package.json"));
const rust = existsSync(join(tauri, "Cargo.toml"));

const steps = [
  ["paleta", "node scripts/check-palette.mjs", root, true],
  ["npm ci", "npm ci", root, pkg && !existsSync(join(root, "node_modules"))],
  ["tipos", "npx tsc --noEmit", root, pkg && existsSync(join(root, "tsconfig.json"))],
  ["tests frontend", "npm test --if-present", root, pkg],
  ["build frontend", "npm run build --if-present", root, pkg],
  ["cargo fmt", `${cargo} fmt --check`, tauri, rust && cargo],
  ["cargo clippy", `${cargo} clippy -- -D warnings`, tauri, rust && cargo],
  ["cargo test", `${cargo} test`, tauri, rust && cargo],
];

let failed = 0;
for (const [name, cmd, cwd, applies] of steps) {
  if (!applies) {
    console.log(`- ${name}: omitido${rust && !cargo && name.startsWith("cargo") ? " (cargo no instalado)" : ""}`);
    continue;
  }
  const r = spawnSync(cmd, { cwd, shell: true, encoding: "utf8" });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`- ${name}: ${ok ? "OK" : "FALLO"}`);
  if (!ok) console.log((r.stdout + r.stderr).trim().split("\n").slice(-30).join("\n") + "\n");
}
console.log(failed ? `\n${failed} paso(s) fallaron` : "\nTodo OK");
process.exit(failed ? 1 : 0);
