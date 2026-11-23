#!/bin/bash
# usage: drun.sh <label> <port> [BUG_MODE]  → container จาก image egov-eservice:local (image เดียวกับ docker compose)
LABEL=$1; PORT=$2; BUGS=$3
D=/tmp/b14/dk/$LABEL; rm -rf $D; mkdir -p $D/data
docker rm -f egov-$LABEL >/dev/null 2>&1
docker run -d --name egov-$LABEL -p $PORT:3000 -e TEST_MODE=1 -e BUG_MODE="$BUGS" -e TZ=Asia/Bangkok -v $D/data:/data egov-eservice:local >/dev/null
for i in $(seq 1 60); do curl -sf http://127.0.0.1:$PORT/api/health >/dev/null && break; sleep 0.5; done
docker logs egov-$LABEL 2>&1 | grep BUG_MODE > $D/bugmode.txt
cd /workspace/plans/egov-eservice/app/e2e
BASE_URL=http://127.0.0.1:$PORT DB_PATH=$D/data/app.db PW_OUT=$D npx playwright test -c /tmp/b14/pw.config.ts > $D/pw.log 2>&1
echo "exit=$?" >> $D/pw.log
docker rm -f egov-$LABEL >/dev/null 2>&1
