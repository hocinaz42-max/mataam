@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Voice Studio

where python >nul 2>nul || (echo Python not found. Install Python 3.11 from python.org and tick "Add to PATH". & pause & exit /b)

if not exist venv (
  echo [1/3] Creating environment... first time only
  python -m venv venv
  call venv\Scripts\activate
  python -m pip install --upgrade pip
  where nvidia-smi >nul 2>nul && (
    echo [2/3] NVIDIA card found - installing GPU version
    pip install torch==2.6.0 torchaudio==2.6.0 --index-url https://download.pytorch.org/whl/cu124
  )
  echo [3/3] Installing program...
  pip install -r requirements.txt
) else (
  call venv\Scripts\activate
)

echo Starting... the browser will open automatically.
python app.py
pause
