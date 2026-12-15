#!/usr/bin/env bash
((BASH_VERSINFO[0] >= 5)) || { echo "✗ $0 requires Bash >= 5, not $BASH_VERSION. Fix: brew install bash; open a fresh shell and rerun repository setup." >&2; exit 1; }
# Opt-in offline asset tools (docs/asset-pipeline.md): headless Blender (bpy) for the model builds
# under scripts/models/, the Python sound-analysis stack, and ffmpeg plus ImageMagick. Repository
# setup, the hooks, the gate and CI never run this. Everything it installs lives outside the
# checkout, under ${XDG_CACHE_HOME:-$HOME/.cache}/georoids-asset-tools/; delete that directory to
# remove it all. Each step skips work already done, so a rerun after a failure resumes.
set -Eeuo pipefail

usage() {
  cat <<'USAGE'
Usage: bash scripts/setup-asset-tools.sh [--blender] [--sound] [--media] [--pinned-python]
  --blender        bpy 5.3.1 (headless Blender) in its own CPython 3.13 venv
  --sound          librosa, scipy, soundfile and numpy in a second CPython 3.13 venv
  --media          ffmpeg and ImageMagick (system packages)
  --pinned-python  use the pinned, checksum-verified CPython 3.13 even when python3.13 is on PATH
No section flag installs every section. Run scripts with bash scripts/asset-tools/run.sh.
USAGE
}

want_blender=false want_sound=false want_media=false pinned_python=false
for arg in "$@"; do
  case "$arg" in
    --blender) want_blender=true ;;
    --sound) want_sound=true ;;
    --media) want_media=true ;;
    --pinned-python) pinned_python=true ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
if ! $want_blender && ! $want_sound && ! $want_media; then
  want_blender=true want_sound=true want_media=true
fi

here="${BASH_SOURCE[0]}"
[[ "$here" == */* ]] || here="./$here"
root="$(CDPATH='' cd -- "${here%/*}/.." && pwd -P)"
cache="${XDG_CACHE_HOME:-$HOME/.cache}/georoids-asset-tools"

# CPython 3.13 from python-build-standalone, used when no working python3.13 is on PATH: bpy 5.3.1
# ships wheels for CPython 3.13 only. To bump, take the new release's SHA256SUMS entries for these
# two install_only_stripped archives.
python_version=3.13.16
python_release=20261001
# The sonames `import bpy` loads from the system on Linux, and the Debian packages that ship them.
bpy_sonames=(libGL.so.1 libX11.so.6 libXrender.so.1 libXi.so.6 libXfixes.so.3 libXext.so.6 libSM.so.6 libICE.so.6 libxkbcommon.so.0)
bpy_packages=(libgl1 libx11-6 libxrender1 libxi6 libxfixes3 libxext6 libsm6 libice6 libxkbcommon0)

step='setup'
scratch_dirs=()
trap 'rm -rf "${scratch_dirs[@]}"' EXIT
on_error() {
  local status=$?
  ((BASH_SUBSHELL > 0)) ||
    echo "✗ setup-asset-tools: $step failed (exit $status at line ${BASH_LINENO[0]}). Fix the cause above and rerun; finished steps are skipped." >&2
}
trap on_error ERR

die() {
  echo "✗ setup-asset-tools: $step: $*" >&2
  exit 1
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -- "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 -- "$1" | cut -d ' ' -f 1
  else
    die 'neither sha256sum nor shasum is installed, so no download can be verified'
  fi
}

is_debian_root() {
  [[ -r /etc/debian_version && "$(id -u)" == 0 ]] && command -v apt-get >/dev/null 2>&1
}

apt_install() { # <package>…
  DEBIAN_FRONTEND=noninteractive apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "$@"
}

platform=''
python_target=''
python_sha256=''
case "$(uname -s) $(uname -m)" in
  'Linux x86_64')
    platform=linux-x64 python_target=x86_64-unknown-linux-gnu
    python_sha256=ffcb50e716789d1a6e1db5e745d4d194ac8ed9b015ccf5eabcaccb179a25e4a8 ;;
  'Darwin arm64')
    platform=macos-arm64 python_target=aarch64-apple-darwin
    python_sha256=d00669acb53c1b014f1fcf5eaea740d8e45c3aff4b1e0244dc0f8697fb211a82 ;;
esac

python_ok() { # <python>: CPython 3.13 that can create a venv with pip
  [[ -x "$1" ]] && "$1" -I -c 'import ensurepip, sys, venv; sys.exit(sys.version_info[:2] != (3, 13))' >/dev/null 2>&1
}

python313=''
ensure_python() {
  local candidate pinned archive actual download
  step='CPython 3.13'
  if ! $pinned_python; then
    candidate="$(command -v python3.13 2>/dev/null || true)"
    if [[ -n "$candidate" ]] && python_ok "$candidate"; then
      python313="$candidate"
      echo "• CPython 3.13: using $candidate"
      return
    fi
  fi
  pinned="$cache/python/cpython-$python_version+$python_release"
  if python_ok "$pinned/bin/python3.13"; then
    python313="$pinned/bin/python3.13"
    echo "• CPython $python_version: already installed"
    return
  fi
  echo "• CPython $python_version: downloading the pinned python-build-standalone $python_release build"
  mkdir -p "$cache/python"
  download="$(mktemp -d "$cache/python/download.XXXXXX")"
  scratch_dirs+=("$download")
  archive="cpython-$python_version+$python_release-$python_target-install_only_stripped.tar.gz"
  curl --fail --silent --show-error --location --retry 3 \
    "https://github.com/astral-sh/python-build-standalone/releases/download/$python_release/${archive//+/%2B}" \
    -o "$download/python.tar.gz"
  actual="$(sha256_of "$download/python.tar.gz")"
  [[ "$actual" == "$python_sha256" ]] ||
    die "$archive has sha256 $actual, not the pinned $python_sha256; refusing to use it"
  tar -xzf "$download/python.tar.gz" -C "$download"
  python_ok "$download/python/bin/python3.13" || die "the verified $archive does not run here"
  rm -rf "$pinned"
  mv "$download/python" "$pinned"
  python313="$pinned/bin/python3.13"
}

ensure_bpy_libraries() {
  local i missing=() packages=() libraries
  [[ "$platform" == linux-x64 ]] || return 0
  step='bpy system libraries'
  libraries="$(PATH="$PATH:/sbin:/usr/sbin" ldconfig -p 2>/dev/null)" || die 'ldconfig -p failed, so the libraries bpy loads cannot be checked'
  for i in "${!bpy_sonames[@]}"; do
    if [[ "$libraries" != *"${bpy_sonames[i]} "* ]]; then
      missing+=("${bpy_sonames[i]}")
      packages+=("${bpy_packages[i]}")
    fi
  done
  ((${#missing[@]} > 0)) || return 0
  if is_debian_root; then
    echo "• bpy system libraries: installing ${packages[*]}"
    apt_install "${packages[@]}"
  elif [[ -r /etc/debian_version ]]; then
    die "bpy needs ${missing[*]}. Install them, then rerun: sudo apt-get install -y ${packages[*]}"
  else
    die "bpy needs ${missing[*]} (X11, GL and xkbcommon runtime libraries). Install them with this system's package manager, then rerun"
  fi
}

# Installs <tool>-requirements.txt into <cache>/<tool>-venv, then imports <probe> to prove it works.
# A marker records the requirements digest and interpreter, so a rerun with both unchanged skips.
ensure_venv() { # <tool> <probe>
  local tool="$1" probe="$2" requirements venv want
  step="$tool venv"
  requirements="$root/scripts/asset-tools/$tool-requirements.txt"
  venv="$cache/$tool-venv"
  [[ -f "$requirements" ]] || die "$requirements is missing"
  want="$(sha256_of "$requirements") $python313"
  if [[ -f "$venv/.georoids-installed" && "$(<"$venv/.georoids-installed")" == "$want" ]] &&
    "$venv/bin/python" -c "$probe" >/dev/null 2>&1; then
    echo "• $tool venv: already installed"
    return
  fi
  rm -f "$venv/.georoids-installed"
  # A venv made by another interpreter is rebuilt; one interrupted mid-install keeps its packages,
  # and pip skips the ones already there.
  if [[ ! -x "$venv/bin/python" || ! -f "$venv/.georoids-python" || "$(<"$venv/.georoids-python")" != "$python313" ]]; then
    rm -rf "$venv"
    "$python313" -m venv "$venv"
    printf '%s\n' "$python313" >"$venv/.georoids-python"
  fi
  echo "• $tool venv: installing $requirements"
  "$venv/bin/python" -m pip install --disable-pip-version-check --no-input --no-cache-dir \
    --require-hashes --only-binary=:all: -r "$requirements" ||
    die "pip did not install $requirements. A hash mismatch means a download is not the pinned file; never edit a hash by hand (scripts/asset-tools/lock-requirements.py regenerates them)"
  "$venv/bin/python" -c "$probe" >/dev/null || die "the $tool venv installed but its imports fail"
  printf '%s\n' "$want" >"$venv/.georoids-installed"
}

ensure_media() {
  local missing=()
  step='ffmpeg and ImageMagick'
  command -v ffmpeg >/dev/null 2>&1 || missing+=(ffmpeg)
  command -v magick >/dev/null 2>&1 || command -v convert >/dev/null 2>&1 || missing+=(imagemagick)
  if ((${#missing[@]} == 0)); then
    echo '• ffmpeg and ImageMagick: present'
    return
  fi
  if is_debian_root; then
    echo "• ffmpeg and ImageMagick: installing ${missing[*]}"
    apt_install "${missing[@]}"
  elif [[ -r /etc/debian_version ]]; then
    die "${missing[*]} missing. Install, then rerun: sudo apt-get install -y ${missing[*]}"
  elif [[ "$(uname -s)" == Darwin ]]; then
    die "${missing[*]} missing. Install, then rerun: brew install ${missing[*]}"
  else
    die "${missing[*]} missing. Install ffmpeg and ImageMagick with this system's package manager, then rerun"
  fi
}

blender_probe='import bpy; print(bpy.app.version_string)'
sound_probe='import librosa, numpy, scipy, soundfile; print(librosa.__version__, scipy.__version__, soundfile.__version__, numpy.__version__)'

if $want_blender || $want_sound; then
  step='platform'
  [[ -n "$platform" ]] ||
    die "the Python asset tools are pinned for linux-x64 and macOS arm64, not $(uname -s) $(uname -m). Use --media alone here"
  mkdir -p "$cache"
  ensure_python
fi
if $want_blender; then
  ensure_bpy_libraries
  ensure_venv blender "$blender_probe"
fi
if $want_sound; then
  ensure_venv sound "$sound_probe"
fi
if $want_media; then
  ensure_media
fi

step='receipt'
receipt=()
if $want_blender || $want_sound; then
  receipt+=("CPython|$("$python313" -c 'import platform; print(platform.python_version())')|$python313")
fi
if $want_blender; then
  receipt+=("Blender (bpy)|$("$cache/blender-venv/bin/python" -c "$blender_probe" 2>/dev/null)|$cache/blender-venv")
fi
if $want_sound; then
  read -r librosa_version scipy_version soundfile_version numpy_version < <("$cache/sound-venv/bin/python" -c "$sound_probe")
  receipt+=("librosa|$librosa_version|$cache/sound-venv")
  receipt+=("scipy, soundfile, numpy|$scipy_version, $soundfile_version, $numpy_version|$cache/sound-venv")
fi
if $want_media; then
  ffmpeg_line="$(ffmpeg -version)"
  ffmpeg_line="${ffmpeg_line%%$'\n'*}"
  read -r -a ffmpeg_words <<<"$ffmpeg_line"
  receipt+=("ffmpeg|${ffmpeg_words[2]}|$(command -v ffmpeg)")
  magick="$(command -v magick 2>/dev/null || command -v convert)"
  magick_line="$("$magick" -version)"
  magick_line="${magick_line%%$'\n'*}"
  read -r -a magick_words <<<"$magick_line"
  receipt+=("ImageMagick|${magick_words[2]}|$magick")
fi
echo '✓ asset tools ready. Run a script with: bash scripts/asset-tools/run.sh <blender|sound> <script.py> [args…]'
for row in "${receipt[@]}"; do
  IFS='|' read -r tool version path <<<"$row"
  printf '  %-24s %-22s %s\n' "$tool" "$version" "$path"
done
