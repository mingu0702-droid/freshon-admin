# Owner WMS same-round handoff

This is a local integration candidate for the private WMS Apps Script with the current fast WMS query. Its manifest stays owner-only and retains the existing OAuth scopes. The sender uses the project's already-approved UrlFetch capability. No new web app, trigger, Gmail scope, or broader Drive scope is used.

- The owner project patch captures the two validated Osan responses from the same existing fetchAll call. The native Sheet's own reconciliation and commit rules still apply. The sender consumes the pair once, after the Sheet lease is released. Network failures are recorded separately and do not change the Sheet outcome or retry either provider request.
- The transmitted fields support round/center/date, dispatch identity, route, stop count, sale amount and delivery identity checks. Phone, driver names, customer names, addresses and source credentials are excluded. The approved reader flag stays off until staff inspect how the captured records project without address evidence.
- Before live activation, review the current owner project version and approve the exact recipient and WMS fields. Use the existing secure configuration channels for the receiver's approval flag and the site-specific derived WMS credential in the owner project's script properties. The raw scheduler signing secret stays with the scheduler. The server only accepts a signed exact-body digest for that site, path, date and Osan center, with a 512 KiB cap and a 5-second body deadline. A single publication may be in progress.
- The receiver's handoff approval is separate from reading or publishing official rounds. The existing archive write approvals and private credentials must also be present. Stage review should confirm a real same-round write and independent readback before deciding whether to enable the official reader. Legacy XLSX and FreshOn releases continue through their original independent index.
- Existing owner GAS clock handlers read MIS, and the Render night and morning WMS path continues to read FreshOn MIS. For an approved nightly capture, set the optional nightly property in the existing scoped handoff settings. It defaults to off. Only the existing owner Fast clock can invoke the hook. The registered clock UID and the corresponding completed MIS receipt must match.
- The hook runs after the clock releases the Sheet lease. In the 21:10 to 22:10 KST window it can read the next delivery day for Osan. One existing WMS login supplies two paired plan and detail batches, with one bounded third pair on drift. A persisted attempt marker prevents a second query after a failure, uncertain acknowledgement or restart. The regular clock keeps its original receipt and the ordinary MIS archive keeps its own write path.
- After reviewing the current owner project, enable the nightly capture only for the approved receiver and existing WMS read account. Confirm the existing clock actually fires within the required window. The first real capture must pass both reconcile checks, complete a verified encrypted write and be independently read back before enabling display. Older official counts cannot supplement a different MIS round.

- The morning MIS job retains its no-duplicate behavior when a verified release already exists. A separately approved newer MIS correction takes precedence as a whole release and has no verified official stop count. If the signed latest MIS revision cannot be read, the reader does not display older official stops as a fallback.
- An owner Fast WMS correction for the current delivery day automatically hands over its verified pair after the existing Sheet publication. That handoff uses the already-read pair and adds no source request or new trigger. See the approved morning release conditions below.


owner-project.patch applies to the protected project's reviewed HEAD archive. It adds capture and after-release hooks for the existing manual and clock paths. Do not apply or deploy it against a different Apps Script version without first revalidating those hooks.

## 오전 공식 회차 보완 후보

- 현행 야간 실행과 다른 상태로 분리한다. 실행 주체는 소유자 프로젝트다. 별도 예약을 설치하지 않는다.
- 일요일을 제외하고 기존 30분 시계의 06시 40분 이상 08시 10분 미만 실행에 한해 오산 당일 계획과 상세를 두 번 짝지어 읽는다. 야간 정상 게시일의 오전 원천 로그인·계획·상세·전송은 0회다. 야간 미완성으로 입증된 날의 오전 보완은 정상 관측 기준 로그인 1회와 원천 요청 4회, 검증된 자료 전송 1회가 발생할 수 있다.
- 상세가 있고 계획이 비어 있거나 전송 전 원천 HTTP 408·429·500·502·503·504인 경우에만 다음 정상 시계에서 20분 이상 경과 후 추가 1회까지 재확인한다. 서명·권한 문제, 전송 여부 불명, 기타 검증 실패를 재시도하지 않는다. 기존 작업과 시트 결과를 변경하지 않는다. 신규 승인이 없으면 코드와 설정을 운영 소유자 프로젝트에 반영하지 않는다.
- 서명 시점 기준 당일과 익일만 받는다. 과거 날짜를 복구하려면 해당 시점의 검증 가능한 계획·상세 원본과 별도 승인 경로가 필요하다. 기존 시점이나 회차 식별자를 변경하지 않는다.

## 배차계획조정 회차 보호

- 기존 설정에 dayRecheck가 명시된 경우 true만 허용한다. 이 항목이 없는 기존 야간 승인 프로젝트는 이 소유자 릴리스의 OPSMAP_WMS_MORNING_RELEASE_가 true일 때만 오전 재확인을 실행한다. 기존 enabled·대상·소유자·실행 영수증과 서명 검증이 모두 필요하다. 별도 예약과 새 권한은 생성하지 않는다. 수집 서버 배포만으로 소유자 스크립트가 변경되지는 않는다.
- 원천 계약은 기존 swfSpec_의 011·배송일별 배차계획조정 계획과 전체 상세다. 소유자 원본의 검색 경로, 총건수·전체 행 파싱, swfReport_의 배정·미배정 처리 일치 여부가 개통 전제다. 단순 일반 배차 조회는 대체 근거가 아니다.
- 허용 창에서 두 쌍을 연속 관측한다. 각 쌍마다 원천 대조와 센터·날짜·ID·금액·배정 근거를 확인한다. 행 순서가 달라도 같은지 비교하며, 배차·배송·착지·분할·취소·주소 등 업무 필드가 변경된 경우에만 세 번째 쌍까지 읽는다. 연속 두 쌍의 일치가 필요하다. 정상 시계 실행당 로그인 한 번, 계획과 상세 합계 정상 네 번·변동 시 최대 여섯 번, 검증된 최종 쌍 인계 최대 한 번이다. 제공사 자체 재시도 제외.
- SOURCE_CHANGED는 재관측 이후에도 원천이 바뀐 상태다. 원천 오류나 수신 불확실성은 자동 덮어쓰지 않는다. 오전 계획 지연과 위 HTTP 일시 장애만 SOURCE_PENDING으로 다음 시계 한 번을 허용하고 다시 같은 유형으로 실패하면 SOURCE_UNRESOLVED로 종료한다. 기존 수동 시트 경로는 별도 동작한다.
- 비교용 부가 필드는 메모리에서만 사용한다. 동일 고객의 별도 배송 ID와 미배정 행을 합치지 않으며 호차별 공식 STOP_LOC_CNT와 SELL_AMT를 유지한다. 고유 고객·지도 위치·전체 배송행·착수는 서로 다른 지표다. 실제 원천의 개별 착지·분할 필드에 대한 수신·보관 규격은 별도 검증이 필요하다. 수신 측 공식 검증을 통과해야만 원장에 반영한다.

### 원천 행 수와 복수 착지 대조
- 기존 소유자 swfRows_의 인증 및 센터·일자 검증을 유지하고 동시 조회한 두 응답 각각의 최상위 정수 DS_TOTALCOUNT와 DS_OUT 행 수 및 검증된 행 수가 같을 때만 진행한다. 일반 시트 계산은 변경하지 않는다.
- 공식 배정 호차의 계획 착수가 고유 고객 수보다 많을 때는 전체 배송 ID가 유일하고 해당 호차 착수가 배송행 수와 일치하며 반복 고객의 배송시점 addressHash가 각기 달라야 한다. 이때도 금액과 배정 검증은 모두 유지한다. 주소 원문, 현재 등록주소, 지도 좌표로 빈 근거를 대체하지 않는다. 근거가 없는 경우 미확인으로 남긴다.
- 이 분기에는 수신 측의 동일 검증과 원본 보관 호환성이 필요하다. 기존 소유자 코드에서 배송시점 해시 공급은 보장되지 않는다. 신규 승인을 가정해 임의의 필드에서 해시를 만들지 않는다.

### 실제 실행과 검증
- 실제 예약은 소유자의 soNativeFreshonClock → sonFastClockTrigger_ 성공 → opsmapRunNightWmsOfficialRound_ 순서다. 일반 MIS 06시 수집이 직접 공식 조회를 호출하지 않는다. 사용자 PC나 직원 브라우저 세션이 필요하지 않다. 기존 시계·소유자 권한·무인 원천 로그인이 모두 유효해야 한다. 오전 실행은 아래의 야간 미완성 증빙을 추가로 요구한다.
- 첫 계획·상세 조회에서 swfRows_가 WMS_AUTH_REJECTED를 반환하면 권한을 재확인하고 한 번만 로그인한다. 새 세션에서 연속 두 관측이 일치해야 한다. 실행당 최대 3쌍을 넘지 않는다. 403, 로그인 자체 실패, 두 번째 이후의 세션 거부는 즉시 보류한다. 오전 재시도는 첫 시도 후 20분이 지나고 다음 기존 시계가 허용 창에 있을 때만 가능하다.
- 소유자 프로젝트의 최신 전체 버전과 대상 파일의 기존 내용을 대조하고 다른 파일을 보존한 채 OfficialWmsRoundHandoff.gs 한 파일만 바꾼다. 시계·설정·계정·권한을 따로 변경하지 않는다. 반영 전 실제 06시 실행 및 후속 작업 종료와 수신 서버 준비를 확인한다. 적용 직후 실프로젝트 파일 일치, 다음 시계의 opsmap-wms-official-observation 상태·관측시각·배정과 미배정 행수 및 금액·착수, 수신 상태, 서명 색인과 직원 지도 반영을 대조한다.
- NOT_SENT는 전송 전 실패이며 RESULT_UNKNOWN은 전송 또는 성공 기록 중 오류다. NOT_ACKNOWLEDGED는 수신 확인 실패다. 전송 불명은 재전송하지 말고 대상 시간대의 게시 기록을 먼저 확인한다. 중단이나 시간 초과로 ATTEMPTED만 남아도 재전송하지 않는다. 원복 시 소유자 프로젝트에서 이 파일만 이전 확인본으로 복구하고 기존 예약 및 게시본은 유지한다.

### 야간 게시 우선과 오전 보완 범위

- 야간 공식 계획 및 상세가 연속 대조를 통과하고 동일 출고일 수신 응답이 PUBLISHED 또는 VERIFIED_NOOP이면 ACKNOWLEDGED를 저장한다. 다음날 동일 출고일·대상·야간 시작시각·관측시각·완료시각을 확인하면 NIGHT_PUBLISHED로 오전 추가 조회 없이 종료한다. 이 증빙은 수신 서버의 당시 정상 응답을 의미한다. 이후 변경이나 현재 직원 화면까지 입증하지는 않는다.
- 새 형식의 야간 기록에 전송 전 실패가 명시된 SOURCE_INCOMPLETE·SOURCE_CHANGED·SOURCE_PENDING만 오전에 보완한다. 일시 장애, 원천 총건수 불일치, 계획과 상세 불일치 및 수집 도중 변경을 포함한다. 야간의 원래 상태는 보존한다. 오전 호출 전과 게시 직전에도 근거를 확인한다.
- 기존 형식, 실행 기록 없음, 대상 불일치, ACKNOWLEDGED 증빙 누락, ATTEMPTED, 전송 후 응답 유실·실패, 인증·권한 문제는 NIGHT_UNKNOWN으로 종료한다. 이 상태에서 새 호출을 시도하지 않으며 실제 수신 기록과 게시 이력을 별도 확인한다.
- 미배정이 있다는 사실만으로 실패로 분류하지 않는다. 배정과 미배정을 분리하고 계획 착수와 금액을 대조한다. 배정 여부와 배차 번호만으로 별도 업무 확정·배송 순서를 추정하거나 새 전송 필드를 추가하지 않는다.

### 기존 시계의 야간 실행 공백 보완 후보 (운영 미적용)

1. 기존 소유자 30분 시계에서 20:30 이상 21:10 미만 한국시간에만 다음날 출고일의 전송 전 표식 ARMED를 같은 잠금 안에서 한 번 작성한다. 기존 같은 날짜 표식은 교체하지 않는다. 사전 기동·추가 트리거·원천 조회가 없다.
2. 21:10 이상 22:10 미만 야간 실제 시도는 먼저 같은 키를 ATTEMPTED로 바꾼다. 야간 게시 성공 또는 전송 결과 불명은 모두 오전에 다시 보내지 않는다.
3. 일요일을 제외하고 06:40 이상 08:10 미만에 유효한 ARMED가 그대로 남은 경우만 기존 서명 경로로 해당일 공식 색인을 확인한다. 서버는 기존 게시자 권한으로 서명 색인만 읽는다. 색인에 해당일이 있으면 종료한다. 색인 자체가 없거나 비었거나 검증 실패 시 원천 조회 없이 보류하고, 기존 다음 시계에서 20분 이상 경과 시 최대 한 차례 더 확인한다.
4. 해당일 부재가 증명되면 기존 연속 관측과 호차별 검산 후 onlyIfAbsent 조건으로 보낸다. 서버는 이 경우 기존 판본 대체를 허용하지 않는다. 동시 게시는 기존 색인 CAS로 방어한다.
5. 먼저 수집 서버를 승인 배포하고 그 후 소유자 프로젝트에서 이 파일을 별도 승인 반영한다. 원복은 반대 순서로 한다. 별도 권한·일정·설정은 불필요하다. 두 시계 모두 실행되지 않았거나 기존 사전 표식이 없는 과거 날짜는 자동 소급하지 않는다. 기존 미완성 원천 보완 경로는 별도로 유지한다.
