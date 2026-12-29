@echo off
setlocal
pushd "%~dp0..\.." || exit /b 1
node tests/monica-e2e/inventory.mjs --matrix
if errorlevel 1 (
  echo Could not build the matrix. Check Node.js and pnpm dependencies above.
  pause
  popd
  exit /b 1
)
start "" "%CD%\.bw\runtime\verification\monica-e2e\matrix.html"
popd
