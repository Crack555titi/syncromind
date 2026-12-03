// Publica una versión en el repo PÚBLICO de instaladores (syncromind-releases) con el latest.json
// que consulta la actualización automática. El código nunca sale del repo privado.
// Uso: node scripts/publicar.mjs <run-id de "Compilar"> [notas]
// Requiere `gh` con sesión iniciada. Lee la versión de src-tauri/tauri.conf.json.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { join, basename } from "node:path";
import { tmpdir } from "node:os";

const PRIVADO = "Crack555titi/syncromind";
const PUBLICO = "Crack555titi/syncromind-releases";
const [run, notas = "Mejoras y correcciones."] = process.argv.slice(2);
if (!/^\d+$/.test(run ?? "")) {
  console.error("Uso: node scripts/publicar.mjs <run-id> [notas]");
  process.exit(2);
}
const raiz = join(import.meta.dirname, "..");
const version = JSON.parse(readFileSync(join(raiz, "src-tauri/tauri.conf.json"), "utf8")).version;
const tag = `v${version}`;
const gh = (...a) => execFileSync("gh", a, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

const dir = mkdtempSync(join(tmpdir(), "syncromind-publicar-"));
gh("run", "download", run, "--repo", PRIVADO, "-D", dir);

function* archivos(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) yield* archivos(p);
    else yield p;
  }
}
const todos = [...archivos(dir)];
const uno = (re, que) => {
  const f = todos.find((p) => re.test(basename(p)));
  if (!f) throw new Error(`Falta ${que} en los artifacts del run ${run}.`);
  return f;
};

// Nombres únicos y con versión en el release.
const salida = mkdtempSync(join(tmpdir(), "syncromind-assets-"));
const subir = [];
const poner = (origen, nombre) => {
  const destino = join(salida, nombre);
  copyFileSync(origen, destino);
  subir.push(destino);
  return nombre;
};
const URL = (n) => `https://github.com/${PUBLICO}/releases/download/${tag}/${encodeURIComponent(n)}`;
const sig = (f) => readFileSync(`${f}.sig`, "utf8").trim();

const win = uno(/-setup\.exe$/, "el instalador de Windows");
const msi = uno(/\.msi$/, "el .msi de Windows");
const mac = uno(/\.app\.tar\.gz$/, "el paquete de macOS");
const lin = uno(/\.AppImage$/, "el AppImage de Linux");
const nWin = poner(win, `SyncroMind_${version}_x64-setup.exe`);
const nMsi = poner(msi, `SyncroMind_${version}_x64.msi`);
const nMac = poner(mac, `SyncroMind_${version}_universal.app.tar.gz`);
const nLin = poner(lin, `SyncroMind_${version}_amd64.AppImage`);
for (const [re, n] of [[/\.dmg$/, `SyncroMind_${version}_universal.dmg`], [/\.deb$/, `SyncroMind_${version}_amd64.deb`], [/\.rpm$/, `SyncroMind_${version}.x86_64.rpm`], [/\.apk$/, `SyncroMind_${version}_android.apk`]]) {
  const f = todos.find((p) => re.test(basename(p)));
  if (f) poner(f, n);
}

const latest = {
  version,
  notes: notas,
  pub_date: new Date().toISOString(),
  platforms: {
    // Cada instalación se actualiza con su mismo tipo de instalador; si no, el .msi y el .exe
    // quedarían instalados a la vez. La clave genérica es el respaldo para versiones que no la distinguen.
    "windows-x86_64-nsis": { signature: sig(win), url: URL(nWin) },
    "windows-x86_64-msi": { signature: sig(msi), url: URL(nMsi) },
    "windows-x86_64": { signature: sig(win), url: URL(nWin) },
    "darwin-aarch64": { signature: sig(mac), url: URL(nMac) },
    "darwin-x86_64": { signature: sig(mac), url: URL(nMac) },
    "linux-x86_64": { signature: sig(lin), url: URL(nLin) },
  },
};
const latestPath = join(salida, "latest.json");
writeFileSync(latestPath, JSON.stringify(latest, null, 2));
subir.push(latestPath);

gh("release", "create", tag, "--repo", PUBLICO, "--title", `SyncroMind ${version}`, "--notes", notas, ...subir);
console.log(`Publicado ${tag} en https://github.com/${PUBLICO}/releases/tag/${tag} (${subir.length} archivos).`);
