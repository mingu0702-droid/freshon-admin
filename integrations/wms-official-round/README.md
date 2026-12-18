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
- An owner Fast WMS correction for the current delivery day automatically hands over its verified pair after the existing Sheet publication. That handoff uses the already-read pair and adds no source request or new trigger. The routine morning owner clock without dayRecheck does not read the official WMS pair, so a new official morning capture requires its own authorized source check.


owner-project.patch applies to the protected project's reviewed HEAD archive. It adds capture and after-release hooks for the existing manual and clock paths. Do not apply or deploy it against a different Apps Script version without first revalidating those hooks.

## 오전 공식 회차 보완 후보

- 현행 야간 실행과 다른 상태로 분리한다. 소유자 프로젝트의 별도 검토와 dayRecheck 활성화가 필요하다. 기본 비활성이고 신규 예약을 설치하지 않는다.
- 일요일을 제외하고 기존 30분 시계의 06시 40분 이상 08시 10분 미만 실행에 한해 오산 당일 계획과 상세를 두 번 짝지어 읽는다. 06시 일반 자료의 상태를 소유자 시계가 직접 읽지 못하므로 활성화 시 정상일에도 로그인 1회와 원천 요청 4회, 검증된 자료 전송 1회가 발생할 수 있다.
- 상세가 있고 계획이 비어 있는 경우에만 다음 정상 시계에서 20분 이상 경과 후 추가 1회까지 재확인한다. 서명·권한 문제, 전송 여부 불명, 기타 검증 실패를 재시도하지 않는다. 기존 작업과 시트 결과를 변경하지 않는다. 신규 승인이 없으면 코드와 설정을 운영 소유자 프로젝트에 반영하지 않는다.
- 서명 시점 기준 당일과 익일만 받는다. 과거 날짜를 복구하려면 해당 시점의 검증 가능한 계획·상세 원본과 별도 승인 경로가 필요하다. 기존 시점이나 회차 식별자를 변경하지 않는다.

## 배차계획조정 회차 보호

- 오전 dayRecheck와 야간 nightly는 서로 독립이며 각각 명시적으로 허용될 때만 기존 시계와 소유자 검증을 통과해 실행한다. 별도 예약과 새 권한은 생성하지 않는다. 수집 서버 배포만으로 소유자 스크립트가 변경되지는 않는다.
- 원천 계약은 기존 swfSpec_의 011·배송일별 배차계획조정 계획과 전체 상세다. 소유자 원본의 검색 경로, 총건수·전체 행 파싱, swfReport_의 배정·미배정 처리 일치 여부가 개통 전제다. 단순 일반 배차 조회는 대체 근거가 아니다.
- 허용 창에서 두 쌍을 연속 관측한다. 각 쌍마다 원천 대조와 센터·날짜·ID·금액·배정 근거를 확인한다. 행 순서가 달라도 같은지 비교하며, 배차·배송·착지·분할·취소·주소 등 업무 필드가 변경된 경우에만 세 번째 쌍까지 읽는다. 연속 두 쌍의 일치가 필요하다. 시계 실행당 로그인 한 번, 계획과 상세 합계 정상 네 번·변동 시 최대 여섯 번, 검증된 최종 쌍 인계 최대 한 번이다. 제공사 자체 재시도 제외.
- SOURCE_CHANGED는 재관측 이후에도 원천이 바뀐 상태다. 원천 오류나 수신 불확실성은 자동 덮어쓰지 않는다. 오전 빈 계획과 정상 상세만 SOURCE_PENDING으로 다음 시계 한 번을 허용하고 다시 비어 있으면 SOURCE_UNRESOLVED로 종료한다. 기존 수동 시트 경로는 별도 동작한다.
- 비교용 부가 필드는 메모리에서만 사용한다. 동일 고객의 별도 배송 ID와 미배정 행을 합치지 않으며 호차별 공식 STOP_LOC_CNT와 SELL_AMT를 유지한다. 고유 고객·지도 위치·전체 배송행·착수는 서로 다른 지표다. 실제 원천의 개별 착지·분할 필드에 대한 수신·보관 규격은 별도 검증이 필요하다. 수신 측 공식 검증을 통과해야만 원장에 반영한다.

### 원천 행 수와 복수 착지 대조
- 기존 소유자 swfRows_의 인증 및 센터·일자 검증을 유지하고 동시 조회한 두 응답 각각의 최상위 정수 DS_TOTALCOUNT와 DS_OUT 행 수 및 검증된 행 수가 같을 때만 진행한다. 일반 시트 계산은 변경하지 않는다.
- 공식 배정 호차의 계획 착수가 고유 고객 수보다 많을 때는 전체 배송 ID가 유일하고 해당 호차 착수가 배송행 수와 일치하며 반복 고객의 배송시점 addressHash가 각기 달라야 한다. 이때도 금액과 배정 검증은 모두 유지한다. 주소 원문, 현재 등록주소, 지도 좌표로 빈 근거를 대체하지 않는다. 근거가 없는 경우 미확인으로 남긴다.
- 이 분기에는 수신 측의 동일 검증과 원본 보관 호환성이 필요하다. 기존 소유자 코드에서 배송시점 해시 공급은 보장되지 않는다. 신규 승인을 가정해 임의의 필드에서 해시를 만들지 않는다.
