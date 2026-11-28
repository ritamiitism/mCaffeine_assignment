@echo off
echo Starting Part 2 - Shopify Product Management API (http://localhost:4000) ...
start "Part2 API" cmd /c "cd /d "c:\Web Developnet\Mcaffeine_assignment\part-2-api" && npm run dev"
echo Starting Part 3 - Centralized Audit Logs Dashboard (http://localhost:4100) ...
start "Part3 Dashboard" cmd /c "cd /d "c:\Web Developnet\Mcaffeine_assignment\part-3-audit-logs" && npm run dev"
echo.
echo Both servers are launching in separate windows.
echo Part 2 API:        http://localhost:4000/health
echo Part 3 Dashboard:  http://localhost:4100
echo.
pause
