// Publica una versión en el repo PÚBLICO de instaladores (syncromind-releases) con el latest.json
// que consulta la actualización automática. El código nunca sale del repo privado.
// Uso: node scripts/publicar.mjs <run-id de "Compilar"> [notas]
// Requiere `gh` con sesión iniciada. Lee la versión de src-tauri/tauri.conf.json.
// El APK de Android se compila y firma AQUÍ, con la clave de %USERPROFILE%\.android-release (nunca sale de la PC).
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { join, basename } from "node:path";
import { homedir, tmpdir } from "node:os";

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
for (const [re, n] of [[/\.dmg$/, `SyncroMind_${version}_universal.dmg`], [/\.deb$/, `SyncroMind_${version}_amd64.deb`], [/\.rpm$/, `SyncroMind_${version}.x86_64.rpm`]]) {
  const f = todos.find((p) => re.test(basename(p)));
  if (f) poner(f, n);
}

/** APK de release (arm64, ~7 MB) firmado con la clave local; null si no hay clave en esta PC. */
function apkLocal() {
  const claves = join(homedir(), ".android-release");
  if (!existsSync(join(claves, "syncromind.jks"))) return null;
  const sdk = process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk");
  const ndk = process.env.NDK_HOME ?? join(sdk, "ndk", readdirSync(join(sdk, "ndk")).sort().pop());
  const jdkBase = "C:\\Program Files\\Microsoft";
  const java = process.env.JAVA_HOME ?? (existsSync(jdkBase) ? join(jdkBase, readdirSync(jdkBase).filter((d) => d.startsWith("jdk-17")).sort().pop() ?? "") : undefined);
  console.log("Compilando el APK de Android firmado en esta PC…");
  const r = spawnSync("npx tauri android build --apk --target aarch64", {
    cwd: raiz,
    shell: true,
    stdio: "inherit",
    env: {
      ...process.env,
      ANDROID_HOME: sdk,
      NDK_HOME: ndk,
      ...(java ? { JAVA_HOME: java } : {}),
      PATH: `${join(homedir(), ".cargo", "bin")}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}`,
      ANDROID_KEYSTORE_PATH: join(claves, "syncromind.jks"),
      ANDROID_KEYSTORE_PASSWORD: readFileSync(join(claves, "contraseña.txt"), "utf8").trim(),
    },
  });
  const apk = join(raiz, "src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk");
  if (r.status !== 0 || !existsSync(apk)) throw new Error("Falló la compilación del APK de Android.");
  return apk;
}
const apk = apkLocal() ?? todos.find((p) => /\.apk$/.test(basename(p)));
if (apk) poner(apk, `SyncroMind_${version}_android.apk`);
else console.warn("Sin APK de Android en esta publicación.");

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
