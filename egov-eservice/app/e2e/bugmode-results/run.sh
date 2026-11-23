#!/bin/bash
# usage: run.sh <label> <port> [BUG_MODE]
LABEL=$1; PORT=$2; BUGS=$3
APP=/workspace/plans/egov-eservice/app
D=/tmp/b14/runs/$LABEL; rm -rf $D; mkdir -p $D
cd $APP
PORT=$PORT DB_PATH=$D/app.db TEST_MODE=1 BUG_MODE="$BUGS" LOG_REQUESTS=0 node server/index.js > $D/server.log 2>&1 &
SPID=$!
for i in $(seq 1 60); do curl -sf http://127.0.0.1:$PORT/api/health >/dev/null && break; sleep 0.5; done
cd $APP/e2e
START=$(date +%s)
BASE_URL=http://127.0.0.1:$PORT DB_PATH=$D/app.db PW_OUT=$D npx playwright test -c /tmp/b14/pw.config.ts > $D/pw.log 2>&1
echo "exit=$? secs=$(( $(date +%s)-START ))" >> $D/pw.log
if [ -n "$REPEAT" ]; then
  BASE_URL=http://127.0.0.1:$PORT DB_PATH=$D/app.db PW_OUT=$D/rep npx playwright test -c /tmp/b14/pw.config.ts > $D/pw2.log 2>&1
  echo "exit=$?" >> $D/pw2.log
fi
kill $SPID; wait $SPID 2>/dev/null
tail -3 $D/pw.log
