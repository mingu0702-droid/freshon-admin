# 운영지도 결정 이력

사용자가 확정한 원칙과 금지한 대안을 함께 기록한다. 날짜가 불명확한 항목은 해당 결정이 재확인된 시점이나 작업 단계로 표시한다. 아래 결정은 기능별 업무 기준이다. 실제 배포 여부와 후보 버전은 [현재 인수인계](CURRENT_STATUS.md)에서 구분한다.

| 확인 시점 | 결정과 적용 범위 | 배경과 금지한 대안 | 변경 시 승인 | 구현과 시험 근거 |
|---|---|---|---|---|
| 정기수집 구조 확정, 12월 17일 재확인 | 수집 서버가 검증·게시하고 직원 본서버는 복원해 재사용 | 직원 요청이 대량 수집을 실행하거나 불완전 세대가 정상본을 대체하는 상황 방지 | 서버별 배포와 수집 실행·일정, 게시를 별도 승인 | [수집 정책](../src/opsmapSyncPolicy.js) · [수집 시험](../test/opsmap-data-sync.test.mjs) |
| 90일 기준 확정, 12월 17일 재확인 | 공식 확정배차·고객코드 기준. 이탈 고객은 일반 화면에서 제외 | 배송완료 이력 의존과 동일 주소 고객의 합병 방지 | 모집단·이력 변경 승인 | [기동](../src/opsmapMapStartup.js) · [등록 시험](../test/opsmap-operating-registration.test.mjs) |
| 신규권역·물류비 기준 재확인 | 500m 동일 센터 요일 합집합과 1km·5km 비용 규칙을 분리 | 최근접만으로 요일 확정, 특수호차 혼입, 엑셀 열 의미 변경 방지 | 판정·단가·출력 변경 승인 | [업무 규격과 구현](BUSINESS_RULES.md) · [엑셀](../test/opsmap-results-xlsx.test.mjs) · [비용](../test/opsmap-logistics-review.test.mjs) |
| WMS 보관 방침 확정 | 공식 자료 자연 누적과 검증 완료 기간만 합산 | 72일 강제 소급 취소. 미확보의 0원 대체와 부분합 오인 방지 | 수집·금액 기준 별도 승인 | [공식 자료](../src/opsmapWmsDispatchExport.js) · [시험](../test/opsmap-wms-dispatch-export.test.mjs) |
| 12월 16일 운영 검증 | 인접호차는 다중 관계와 고유 고객 집계를 유지하며 기존 호차색을 공통 고정 | 대표 한 곳으로 귀속하거나 지도 이동·정기수집마다 재배색하지 않음 | 집계 변경과 기존색 교체 승인 | [인접 관계](../public/opsmap/adjacent-routes.mjs) · [색상 추가](../scripts/append-route-colors.mjs) · [시험](../test/adjacent-routes.test.mjs) |
| 12월 16일 출입정보 검증 | FreshOn 고객관리 단건 직접 조회와 최종 권한 재검증 | 과거 메모로 대체, 선조회, 직원 간 공유 방지 | 원천·인증 변경 승인 | [직접 조회](../src/opsmap-abc/freshonCurrentDetail.js) · [시험](../test/freshon-current-detail.test.mjs) |
| 사진 제거 및 센터 범위 확정 | 직원 사진 메뉴 제거. 배송기사이력과 공용 인증·전송 유지. 캠프 세 곳 중 오산만 출발지 | 메뉴 자동 복원, 공용 모듈 삭제, 영남 전체 미지원 처리 금지 | 메뉴·센터 동작 변경 승인 | [운행](../src/stageDatedDelivery.js) · [캠프](../public/opsmap/navigation-ui.js) · [격리 시험](../test/opsmap-delivery-session-isolation.test.mjs) |
| 독립 TMS 경계 재확인 | 별도 프로그램과 실행 환경. 승인된 읽기 규격만 협의 | 운영지도 안에 배차 편집·저장·연산·메뉴를 넣거나 위임을 개통으로 간주하지 않음 | 연동별 권한과 실제 개통 별도 승인 | [원천과 경계](DATA_SOURCES.md) · [공식 자료 시험](../test/opsmap-wms-dispatch-export.test.mjs) |
| 12월 17일 안정화 | 최신 등록 상호·주소를 보호하고 정상 상세주소만 보완. 검색과 캠프 시인성 보존 | 과거 응답의 덮어쓰기, 선택 고객 혼입, 자동삭제의 선클릭 조건 방지 | 화면 정책 및 본서버 반영 승인 | [상세](../src/stageStoreDetails.js) · [화면](../public/opsmap/map-phase2b-runtime.js) · [재검색](../test/r9-unified-search-controller.test.mjs) |
| 12월 17일 좌표 정책 최종 정정 | 수집 단계에서 영구 좌표를 검증하고 원장에 게시해 고정핀으로 재사용 | 선택형·브라우저 전용 임시핀, 접속 시 일괄 재조회, 검색 성공을 확보로 집계하는 안을 거절. 미등록 주소 임시핀은 보존 | 위치 기준, 원천 저장, 원장 게시와 서버별 배포를 분리 승인 | [좌표 정책](COORDINATE_POLICY.md) · [연결](../src/opsmapSharedCoordinateRegistry.js) · [시험](../test/opsmap-shared-coordinate-registry.test.mjs) |

## 다음 결정 기록 방법

새 결정마다 확인 시점, 배경, 적용 범위와 제외 범위, 대체되는 결정, 금지된 대안, 변경 승인 단위, 구현·시험 경로를 한 행에 남긴다. 승인되지 않은 제안은 미확정으로 분리한다. 충돌과 영향을 설명하고 최신 명시적 결정을 확인한 후 관련 규격과 필요 시 루트 지침을 같은 변경에 포함한다. 운영 상태는 실측 근거가 생길 때 별도로 갱신한다. 실제 고객정보, 원문 대화, 인증자료는 기록하지 않는다.


## 12월 17일 상호명 최종 보완 결정

사용자 확인 주소의 영구 위치 반영과 향후 자동 판정의 승인은 분리한다. 주소만으로 결론을 내리지 않고 미확보 건에 한해 상호·지점·지역 근거를 추가하며 공식 주소 검증과 실제 배송 근거를 교차 확인한다. 클릭 의존·임시핀·개별 코드 예외·저장조건 우회는 금지한다. [검토 모듈](../src/opsmapShopReviewBatch.js)과 [회귀시험](../test/opsmap-shop-recovery.test.mjs)을 참조한다.
