@echo off
rem Runs every check: secrets, backend, frontend and the Java ranker. Stops at the first failure.
setlocal
echo === Secrets ===
node scripts\check-secrets.mjs || exit /b 1
if not exist backend\node_modules (
  echo ERROR: backend\node_modules is missing. Run "npm install" in backend and in frontend first.
  exit /b 1
)
if not exist frontend\node_modules (
  echo ERROR: frontend\node_modules is missing. Run "npm install" in backend and in frontend first.
  exit /b 1
)
echo === Backend: types, lint, formatting, unit tests ===
pushd backend || exit /b 1
call npm run verify || (popd & exit /b 1)
popd
echo === Frontend: types, lint, formatting, build ===
pushd frontend || exit /b 1
call npm run verify || (popd & exit /b 1)
popd
where javac >nul 2>&1 || (echo === Java ranker: skipped, JDK 25 not found === & goto done)
echo === Java ranker: compile and tests ===
pushd ranker || exit /b 1
call build.cmd || (popd & exit /b 1)
call test.cmd || (popd & exit /b 1)
popd
:done
echo ALL CHECKS PASSED
