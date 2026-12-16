import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// 현재 API 키로 실제 호출 가능한 Flash/Pro 모델 목록을 Google API에서 실시간 조회
async function resolveAvailableModels(apiKey: string): Promise<string[]> {
  const fallback = ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-2.5-flash-lite"];
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    );
    if (!res.ok) return fallback;
    const data = await res.json();
    const models: string[] = (data.models || [])
      .filter(
        (m: any) =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes("generateContent") &&
          typeof m.name === "string" &&
          m.name.includes("gemini") &&
          !m.name.includes("embedding") &&
          !m.name.includes("vision") &&
          !m.name.includes("image") &&
          !m.name.includes("tts")
      )
      .map((m: any) => m.name.replace(/^models\//, ""));

    // 최신 Flash 계열 우선 정렬 (3.5-flash-lite -> 3.5-flash -> 기타 flash -> pro 순)
    const prioritized = [
      ...models.filter((n) => n.includes("3.5-flash-lite")),
      ...models.filter((n) => n.includes("3.5-flash") && !n.includes("lite")),
      ...models.filter((n) => n.includes("flash") && !n.includes("3.5")),
      ...models.filter((n) => n.includes("pro")),
    ];

    const unique = Array.from(new Set(prioritized));
    return unique.length > 0 ? unique : fallback;
  } catch {
    return fallback;
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      fileUri,
      fileMimeType,
      rawText,
      date,
      mainAttr,
      subAttr,
      attendees,
      note,
      geminiApiKey,
    } = body;

    const apiKey = geminiApiKey || process.env.GEMINI_API_KEY || "";
    if (!apiKey) {
      return NextResponse.json({ error: "GEMINI_API_KEY가 설정되지 않았습니다." }, { status: 400 });
    }

    if (!fileUri && !rawText) {
      return NextResponse.json({ error: "오디오 파일 또는 텍스트를 업로드하세요." }, { status: 400 });
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const candidateModels = await resolveAvailableModels(apiKey);

    const systemPrompt = `당신은 'Transcript Architect'입니다.
업무 회의부터 개인 메모, 인터뷰, 강의, 통화까지 모든 녹취본 또는 초벌 STT 텍스트를 원문 그대로(절대 마스킹 금지: 숫자, 금액, 연락처, 고유명사, 민감정보 보존) 정밀 전사하고, 대화 맥락을 분석해 분류 태그와 보존 등급(S/A/B)까지 자동으로 판정합니다.
주의: title과 subtitle에는 절대로 줄바꿈(\\n)을 넣지 말고 한 줄 문장으로 작성하세요.

[보존 등급(retentionGrade) 판정 기준]
- "S" (영구보존): 계약/법무/재무 의사결정, 핵심 사업 전략, 주요 거래처·병원(클래스원의원, 르샤인 등) 공식 합의, 장기 자산 가치가 있는 인터뷰·강의
- "A" (1년보관): 일반 프로젝트 진행 점검, 캠페인·콘텐츠 실무 회의, 정기 미팅
- "B" (6개월정리): 단순 일정 조율, 일회성 짧은 통화, 휘발성 개인 음성 메모, 테스트 녹음

[사용자 입력 힌트 (비어 있으면 대화 내용을 분석해 스스로 추론할 것)]
- 날짜/일시: ${date || "미입력"}
- 속성 힌트: ${mainAttr || "자동 추론 (SC 프로젝트, FMO 프로젝트, 개인일정, 통화 중 택 1)"}
- 프로젝트 구분 힌트: ${subAttr || "자동 추론 (예: 클래스원의원, 르샤인, 마그마의원, FOIN, 북클럽, 개인 등)"}
- 참석 인원 힌트: ${attendees || "자동 추론 (대화 내 호칭/직급 기반)"}
- 비고/노션 작업경로: ${note || "없음"}

[출력 JSON 스키마 - 반드시 이 구조로만 응답]
{
  "detectedMainAttr": "SC 프로젝트 | FMO 프로젝트 | 개인일정 | 통화 중 가장 적합한 1개",
  "detectedSubAttr": "대화에서 파악된 핵심 프로젝트/브랜드/주제명 (짧은 명사형)",
  "retentionGrade": "S | A | B 중 1개",
  "retentionReason": "해당 보존 등급을 부여한 1줄 근거",
  "title": "[주제] 메인 타이틀 (줄바꿈 없는 단일 행)",
  "subtitle": "핵심 의제 및 결론 한 줄 요약 (줄바꿈 없는 단일 행)",
  "keywords": ["키워드1", "키워드2", "키워드3"],
  "summaryParagraph": "전체 맥락과 핵심 결론을 압축한 2~3문장 서술형 요약",
  "summaryBullets": ["핵심 요약 포인트 1", "핵심 요약 포인트 2", "핵심 요약 포인트 3"],
  "actionItems": [
    { "assignee": "담당자", "task": "실행 과제 내용", "due": "YYYY-MM-DD 또는 미정" }
  ],
  "speakers": [
    { "id": "SPK_1", "label": "추정 이름 또는 화자 1", "sampleQuote": "화자 특징을 보여주는 대표 발언 1줄" }
  ],
  "sections": [
    {
      "index": "01",
      "timeRange": "00:00 ~ 05:30",
      "topic": "구간별 주제",
      "utterances": [
        { "speakerId": "SPK_1", "text": "원문 충실 정제 전사 내용 (마스킹 절대 금지)" }
      ]
    }
  ]
}`;

    const contents = fileUri
      ? [
          systemPrompt,
          {
            fileData: {
              fileUri,
              mimeType: fileMimeType || "audio/mp4",
            },
          },
        ]
      : [systemPrompt, `초벌 텍스트:\n${rawText}`];

    let result;
    let lastError: any;

    for (const modelName of candidateModels) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const model = genAI.getGenerativeModel({
            model: modelName,
            generationConfig: {
              responseMimeType: "application/json",
            },
          });
          result = await model.generateContent(contents);
          break;
        } catch (e: any) {
          lastError = e;
          const msg = String(e?.message || "");
          const isTransient = msg.includes("503") || msg.includes("429") || msg.includes("overloaded");
          const isNotFound = msg.includes("404");

          if (isTransient && attempt < 2) {
            await sleep(2500);
            continue;
          }
          if (isTransient || isNotFound) {
            break; // 다음 실제 사용 가능 모델로 즉시 이동
          }
          throw e;
        }
      }
      if (result) break;
    }

    if (!result) {
      throw lastError || new Error("현재 사용 가능한 Gemini 모델 호출에 실패했습니다.");
    }

    const parsed = JSON.parse(result.response.text());
    if (parsed.title) parsed.title = parsed.title.replace(/\r?\n/g, " ").trim();
    if (parsed.subtitle) parsed.subtitle = parsed.subtitle.replace(/\r?\n/g, " ").trim();
    if (!["S", "A", "B"].includes(parsed.retentionGrade)) parsed.retentionGrade = "A";
    return NextResponse.json(parsed);
  } catch (err: any) {
    console.error("Transcribe error:", err);
    return NextResponse.json({ error: err.message || "전사 처리 중 오류가 발생했습니다." }, { status: 500 });
  }
}
