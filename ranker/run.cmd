@echo off
rem Optional: set RANKER_SECRET=your-secret (must equal WEBHOOK_SECRET in backend\.env), RANKER_PORT=8090
java -cp out ctx.Main
