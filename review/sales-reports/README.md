# 뚜비 예약 작업 검토 절차

여기에는 합성자료만 둔다. 업무 원장 저장소나 소스 저장소를 분석 계정에 통째로 허용하지 않는다. 현재 코드는 네트워크와 예약을 사용하지 않으며 저장 폴더는 운영 저장소 밖에 둔다.

## 뚜비 담당자 시험

1. 검토 브랜치의 review/sales-reports/input/weekly/sample.json 과 input/monthly/sample.json 중 지정 파일 하나만 읽는다. 회사 자료와 인증값은 사용하지 않는다. 결과 예시는 analysis/weekly/sample.json 및 analysis/monthly/sample.json이다.
2. 입력의 kind, window, version을 순서까지 복사한다. writtenAt은 UTC 밀리초 ISO 형식으로 쓴다. result.schema.json을 따른다. 각 절은 문장 객체의 배열이다. 순서는 종합 실적, 금액 증감, 차량 생산성, 센터·권역, 브랜드·판매유형, 거래 점포, 특이사항, 관리자 확인, 종합 의견, 분석 한계이다. 문장마다 refs에 입력 metrics의 근거 키를 적는다. 금액은 {now_total}원, 비율은 {pct_total}%, 수량은 {now_stops}착과 같이 쓴다. 텍스트에 금액과 날짜를 직접 쓰지 않는다. 코드, 링크, 실행 명령, 회원 정보, 영업 전망을 쓰지 않는다.
3. now와 prev는 확보 기간 소계이고 diff와 pct는 비교 가능할 때만 제공된다. pct는 퍼센트 단위다. amount는 배정액, total은 총액, excluded는 생산성 제외액, unassigned는 그중 미배정이다. regular, charter, cheok은 호차 유형이다. stops는 실제 하차 횟수가 아닌 확정호차별 고유 고객 추정치다. p10·p50·p90은 호차 배송금액 분포다. stopEffect는 직전 착지당 금액을 고정한 배정액 변화, ticketEffect는 남은 변화다. mix는 공통 거래를 제외한 구성 효과다. firstObserved는 관측 범위에만 유효하다. smallLimit이 없으면 소액 다착 여부를 단정하지 않는다. 브랜드·채널 미분류는 무실적으로 쓰지 않는다.
4. 예약 계정에서 합성 입력 판본을 읽었는지 먼저 확인한다. 무인 쓰기 권한이 확인된 격리 시험 저장소가 있는 경우에만 inbox/{kind}/{version}.json에 새 파일 하나를 제안한다. 기존 파일은 덮어쓰지 않는다. 권한 요청이나 확인이 뜨면 중단하고 생성 JSON으로 반자동 시험한다. 자동 쓰기와 직원 게시 승인을 분리한다.

## 보관 담당자 시험

node scripts/review-sales-report.mjs fixtures 는 고정 합성 예시를 만든다. node --test test/sales-publication.test.mjs 로 정상·부정 사례를 검증한다. 실제 게시 시험은 저장소 밖 접근 제한된 디렉터리에서만 한다. anon.json과 approved.json을 담당자가 보관한다. approved.json은 검토한 집계 차원별 표시명 catalog와 history 배열을 갖는다. history의 각 요소는 주기 week 또는 month와 기준일의 쌍이다. 익명 거래처 별칭과 행 자료를 뚜비에 보내지 않는다.

- node scripts/review-sales-report.mjs prepare DIR week YYYY-MM-DD 로 집계 입력을 만든다. month도 같다. 승인된 집계만 수동 인계할 수 있다.
- node scripts/review-sales-report.mjs verify DIR week YYYY-MM-DD RESULT 로 결과를 대조한다. 산문과 지표 간 의미, 회사 기밀, 부적절한 인과 해석은 사람이 검토한다.
- 검토 후 한 번만 node scripts/review-sales-report.mjs approve DIR week YYYY-MM-DD RESULT 를 실행한다. 교체 시 마지막에 현재 결과 ID를 붙인다. 다른 판본·중복·동시 변경은 검증한다. 결과 파일은 불변이며 색인은 임시 파일을 같은 디렉터리에서 교체한다. 중단 후 잠금이 남으면 실행 종료와 정상 색인 확인 후 담당자가 처리한다.
- node scripts/review-sales-report.mjs rollback DIR week YYYY-MM-DD OLD_ID CURRENT_ID 로 같은 원천의 이전 정상 결과만 복원한다. 원천이 바뀌면 재분석한다. status로 상태를 확인한다.
- node scripts/build-sales-preview.mjs DIR/anon.json DIR/새미리보기.html DIR 로 기간별 검증 결과를 넣는다. 정적 격리본이라 승인 후 새로 생성한다. 원격 서비스는 연결하지 않는다.

운영 적용에는 기존 수집 완료 후 별도 집계 파일 생성, 승인된 비공개 교환 위치, 직원별 읽기 검증, 현행 원천 판본 확인, 검토 후 승인된 결과만 반환하는 경로가 필요하다. GitHub 저장소 Contents 권한은 폴더별 격리를 보장하지 않는다. 별도 승인된 전용 저장소가 없으면 운영 원장 접근을 넓히지 않는다. GitHub 동시 쓰기는 직전 파일 SHA 조건과 단일 게시자를 사용해야 하며 이 격리본의 잠금은 로컬 파일시스템 범위다.
