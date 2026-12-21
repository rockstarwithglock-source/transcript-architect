# Audio Pipelines by Saul Kim (v9)

## v9 Audit & 반영 내역
1. **브랜딩 및 UI 카피 개편:** 메인 타이틀 `Audio Pipelines by Saul Kim`, 서브 카피 `브라우저 스트리밍 전사(무압축 전문) · 자동 분류 · GDrive 등급별 적재 · Notion 아카이브.`, 토글 `▼ 드롭다운 (화자 · 주제 · 초벌 텍스트 입력)`, 실행 CTA `AUDIT NOW.` 적용.
2. **오디오 MIME 타입 정규화 (`audio/x-m4a` → `audio/mp4`):** 삼성 음성 녹음기 등 모바일 기기에서 `.m4a` 업로드 시 브라우저가 `audio/x-m4a`를 반환해 Gemini API에서 `400 INVALID_ARGUMENT`가 발생하던 결함을 원천 차단.
3. **REST API 카멜케이스 규격 & `ACTIVE` 상태 폴링:** `fileData` / `fileUri` / `mimeType` 표준 REST 페이로드 적용 및 42MB 대용량 오디오 파일 인덱싱 완료(`ACTIVE`) 대기 루프 탑재.
