# Transcript Architect v8 (브라우저 직접 스트리밍 전사 · 무압축 전문 · Single-Pass 아카이브)

## v8 핵심 개선 사항
1. **Vercel 60초 타임아웃 완전 제거:** 브라우저에서 Gemini API를 스트리밍(`streamGenerateContent`)으로 직접 호출하므로 40~90분 장시간 녹음도 중간에 잘리지 않습니다.
2. **채팅창 수준 무압축 전문 추출:** JSON 출력 강제로 인한 본문 축약을 없애고, 구조화 마크다운 스트림을 실시간 파싱하여 `Speaker Lock`, `GDrive 등급별 자동 적재`, `개인 Notion Master DB 저장`과 100% 호환되도록 설계했습니다.
3. **OAuth 환경변수 공백 자동 정제:** `.trim()` 처리를 추가해 복사 시 앞뒤 공백으로 인한 `invalid_grant` 오류를 방지합니다.
