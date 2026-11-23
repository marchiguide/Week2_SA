# REPORT · egov-eservice

run_id `dagplan-egov-eservice-20261118-153604` · run directory `/workspace/.agent-team/dagplan-egov-eservice-20261118-153604`

สถานะจาก state.json: ok 14

run dagplan-egov-eservice-20261118-153604 · tokens = input + output จาก ledger ของ run

| บล็อก | สกิล | บัญชีแผน | บัญชีจริง | นาทีแผน | นาทีจริง | tokens in | tokens out | tokens รวม | สถานะ |
|---|---|---|---|---|---|---|---|---|---|
| B01 | yolo | yolo1 | yolo1,yolo3 | 25.0 | 1.7 | 222 | 8708 | 8930 | ok |
| B02 | yolo | yolo2 | yolo4 | 12.5 | 1.9667 | 28 | 17509 | 17537 | ok |
| B03 | yolo | yolo4 | yolo2,yolo4 | 12.5 | 1.9667 | 82 | 32783 | 32865 | ok |
| B04 | yolo | yolo3 | yolo3 | 12.5 | 3.5167 | 20 | 10485 | 10505 | ok |
| B05 | yolo | yolo2 | yolo4 | 12.5 | 3.5333 | 34 | 22665 | 22699 | ok |
| B06 | yolo | yolo3 | yolo2,yolo4 | 12.5 | 1.7833 | 78 | 34594 | 34672 | ok |
| B07 | yolo | yolo1 | yolo2 | 12.5 | 4.75 | 84 | 67467 | 67551 | ok |
| B08 | yolo | yolo3 | yolo2 | 25.0 | 13.3667 | 118 | 90627 | 90745 | ok |
| B09 | yolo | yolo4 | yolo3 | 12.5 | 9.4833 | 100 | 51839 | 51939 | ok |
| B10 | yolo | yolo1 | yolo3 | 12.5 | 3.05 | 46 | 19596 | 19642 | ok |
| B11 | yolo | yolo4 | yolo4 | 25.0 | 12.4833 | 98 | 69616 | 69714 | ok |
| B12 | yolo | yolo1 | yolo1,yolo3 | 25.0 | 5.8667 | 102 | 46023 | 46125 | ok |
| B13 | yolo | yolo2 | yolo1,yolo4 | 25.0 | 5.7333 | 156 | 39526 | 39682 | ok |
| B14 | yolo | yolo2 | yolo3 | 25.0 | 37.05 | 72 | 29505 | 29577 | ok |

## การย้ายบัญชี (failover ของ agent-team)

| งาน | จาก | ไป | เหตุผล |
|---|---|---|---|
| B09 | yolo4 | yolo3 | บัญชี yolo4 หยุดรับงาน: โควตา 82% ≥ เกณฑ์ 80% |
| B11 | yolo2 | yolo1 | บัญชี yolo2 หยุดรับงาน: โควตา 101% ≥ เกณฑ์ 80% |
| B12 | yolo3 | yolo1 | บัญชี yolo3 หยุดรับงาน: โควตา 80% ≥ เกณฑ์ 80% |
| B14 | yolo3 | yolo1 | บัญชี yolo3 หยุดรับงาน: โควตา 80% ≥ เกณฑ์ 80% |
| B14 | yolo1 | - | บัญชี yolo1 หยุดรับงาน: โควตา 100% ≥ เกณฑ์ 80% |

## ตัวปรับ k (เวลาจริง ÷ เวลาแผน ต่อสกิล)

run นี้: {"yolo": 0.3894} · บันทึกลง `/workspace/plans/calib.json` แล้ว (plan ครั้งถัดไปใช้ k นี้) · k สะสม: {"yolo": 0.278}

## ภาพ

![](gantt-actual.png)
![](compare.png)
