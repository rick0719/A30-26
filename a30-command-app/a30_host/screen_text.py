#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A30 Local Screen OCR (Windows Native / Offline)
Extrai texto de um screenshot localmente usando o OCR nativo do Windows
(Windows.Media.Ocr via PowerShell) ou Tesseract se disponivel no Linux.
Nenhuma imagem e enviada para a nuvem.
"""
from __future__ import annotations

import os
import platform
import shutil
import subprocess
import tempfile
from typing import Dict, Optional


_PS_OCR_SCRIPT = r"""
param([string]$ImgPath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null

$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImgPath)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) {
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new("en-US"))
}
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
Write-Output $result.Text
"""


def run_local_ocr(image_path: str) -> Dict[str, object]:
    """Executa OCR offline em uma imagem local."""
    if not image_path or not os.path.exists(image_path):
        return {"ok": False, "engine": "none", "text": "", "error": "Imagem nao encontrada."}

    system = platform.system().lower()
    if system == "windows":
        with tempfile.NamedTemporaryFile("w", suffix=".ps1", delete=False, encoding="utf-8") as tf:
            tf.write(_PS_OCR_SCRIPT)
            script_path = tf.name
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script_path, os.path.abspath(image_path)],
                capture_output=True,
                text=True,
                timeout=20,
            )
            if proc.returncode == 0:
                return {"ok": True, "engine": "windows-native-ocr", "text": proc.stdout.strip()}
            return {"ok": False, "engine": "windows-native-ocr", "text": "", "error": (proc.stderr or proc.stdout).strip()[:400]}
        except Exception as exc:
            return {"ok": False, "engine": "windows-native-ocr", "text": "", "error": str(exc)}
        finally:
            try:
                os.remove(script_path)
            except OSError:
                pass

    # Fallback offline em Linux/Termux usando tesseract se instalado
    tess = shutil.which("tesseract")
    if tess:
        try:
            proc = subprocess.run([tess, image_path, "stdout"], capture_output=True, text=True, timeout=20)
            return {
                "ok": proc.returncode == 0,
                "engine": "tesseract",
                "text": proc.stdout.strip(),
                "error": "" if proc.returncode == 0 else proc.stderr.strip()[:300],
            }
        except Exception as exc:
            return {"ok": False, "engine": "tesseract", "text": "", "error": str(exc)}

    return {
        "ok": False,
        "engine": "unavailable",
        "text": "",
        "error": "OCR nativo requer Windows 10/11 ou tesseract instalado.",
    }


def capture_and_ocr(png_bytes: Optional[bytes] = None) -> Dict[str, object]:
    """Salva bytes PNG temporariamente e executa OCR offline."""
    if not png_bytes:
        return {"ok": False, "engine": "none", "text": "", "error": "Nenhum screenshot fornecido."}
    fd, path = tempfile.mkstemp(suffix=".png")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(png_bytes)
        return run_local_ocr(path)
    finally:
        try:
            os.remove(path)
        except OSError:
            pass
