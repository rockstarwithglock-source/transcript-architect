# Transcript Architect v2 (Vercel 배포 가이드)

## 1. Notion 데이터베이스 사전 준비
Notion에서 새 데이터베이스(전체 페이지)를 만들고 아래 7개 속성(Property)을 정확히 생성하세요:
- `제목` (제목 / Title)
- `프로젝트` (선택 / Select)
- `자료성격` (선택 / Select: `클라이언트 미팅`, `내부 전략회의`, `인터뷰/리서치`, `강의/스터디`, `개인 메모`)
- `참석인원` (텍스트 / Rich Text)
- `키워드` (다중 선택 / Multi-select)
- `관련작업경로` (텍스트 / Rich Text)
- `원본파일링크` (URL)

생성 후 우측 상단 `...` → `연결(Connections)`에서 본인의 Notion Integration을 추가합니다.

## 2. Vercel 환경 변수 설정
- `GEMINI_API_KEY`
- `NOTION_TOKEN`
- `NOTION_DATABASE_ID`
