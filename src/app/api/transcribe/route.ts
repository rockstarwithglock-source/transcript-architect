import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function resolveAvailableModels(apiKey: string): Promise<string[]> {
  const fallback = ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash-lite"];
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

    // 장시간 오디오의 문맥 파악과 상세 전사 품질을 위해 3.5-flash를 1순위로 배치
    const prioritized = [
      ...models.filter((n) => n.includes("3.5-flash") && !n.includes("lite")),
      ...models.filter((n) => n.includes("3.5-flash-lite")),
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
녹음 파일의 처음부터 끝까지 단 하나의 핵심 논점이나 발언도 임의로 생략·축약('...' 처리 절대 금지)하지 않고, 컨설팅 보고서 수준의 구조화된 요약과 전체 시간대별 정밀 전사본을 작성합니다.

[절대 준수 원칙]
1. **완전 전사 (No Truncation / No Skipping):** 오디오 시작(00:00)부터 종료 시점까지 전체 러닝타임을 빠짐없이 커버하세요. 대화를 몇 줄로 뭉뚱그리지 말고, 화자가 바뀔 때마다 실제 발언의 맥락, 수치(금액, 비율, 일정, 인원), 고유명사, 논거가 온전히 살아나도록 구어체 문장을 매끄럽게 정제해 기록하세요.
2. **화자 분리 정밀화:** 목소리 톤, 호칭, 역할(예: 본부장, 병원 측, SC 측 등)을 구분해 SPK_1, SPK_2, SPK_3... 로 세분화하세요. 한 사람이 말한 것처럼 뭉치지 마세요.
3. **고밀도 요약 & 주체별 Action Item:**
   - summaryParagraph: 핵심 방향성, 전환 가설, 합의된 숫자를 포함한 3~4문장 압축 보고.
   - summaryBullets: [핵심 방향성], [타겟/수가 전략], [마케팅/채널 운영], [인력/프로세스] 등 주요 쟁점별 구체적 합의 사항을 5~8개 항목으로 상세 정리 (구체적 수치 필수 포함).
   - actionItems: 실행 주체(예: 병원 측, SC 측, 또는 담당자명)별로 구체적 실행 과제와 조건·기한을 빠짐없이 도출.
4. **단일 행 제목 규칙:** title과 subtitle에는 줄바꿈(\\n)을 넣지 마세요.

[보존 등급(retentionGrade) 판정 기준]
- "S" (영구보존): 계약/법무/재무/수수료 정책, 핵심 사업 전략, 주요 거래처·병원 공식 합의, 장기 자산 가치가 있는 인터뷰·강의
- "A" (1년보관): 일반 프로젝트 진행 점검, 캠페인·콘텐츠 실무 회의, 정기 미팅
- "B" (6개월정리): 단순 일정 조율, 일회성 짧은 통화, 휘발성 개인 음성 메모, 테스트 녹음

[사용자 입력 힌트]
- 날짜/일시: ${date || "미입력"}
- 속성 힌트: ${mainAttr || "자동 추론 (SC 프로젝트, FMO 프로젝트, 개인일정, 통화 중 택 1)"}
- 프로젝트 구분 힌트: ${subAttr || "자동 추론"}
- 참석 인원 힌트: ${attendees || "자동 추론"}
- 비고/노션 작업경로: ${note || "없음"}

[출력 JSON 스키마 - 반드시 이 구조로만 응답]
{
  "detectedMainAttr": "SC 프로젝트 | FMO 프로젝트 | 개인일정 | 통화 중 가장 적합한 1개",
  "detectedSubAttr": "핵심 프로젝트/브랜드/주제명",
  "retentionGrade": "S | A | B 중 1개",
  "retentionReason": "보존 등급 판정 근거 1줄",
  "title": "[주제] 메인 타이틀 (줄바꿈 없는 단일 행)",
  "subtitle": "핵심 의제 및 결론 한 줄 요약 (줄바꿈 없는 단일 행)",
  "keywords": ["키워드1", "키워드2", "키워드3", "키워드4", "키워드5"],
  "summaryParagraph": "전체 회의의 핵심 방향성, 합의된 수치/정책, 최종 결론을 담은 3~4문장 요약",
  "summaryBullets": [
    "핵심 합의 및 논의 사항 1 (수치·조건 포함)",
    "핵심 합의 및 논의 사항 2",
    "핵심 합의 및 논의 사항 3",
    "핵심 합의 및 논의 사항 4",
    "핵심 합의 및 논의 사항 5"
  ],
  "actionItems": [
    { "assignee": "담당 주체 또는 이름", "task": "구체적 실행 과제 및 세부 조건", "due": "YYYY-MM-DD 또는 기한/조건" }
  ],
  "speakers": [
    { "id": "SPK_1", "label": "추정 이름 또는 역할 (예: 김소망, 병원 측 A 등)", "sampleQuote": "대표 발언 1줄" }
  ],
  "sections": [
    {
      "index": "01",
      "timeRange": "00:00 ~ 05:30",
      "topic": "구간별 소주제",
      "utterances": [
        { "speakerId": "SPK_1", "text": "생략 없이 정제된 전체 발언 내용" },
        { "speakerId": "SPK_2", "text": "생략 없이 정제된 전체 발언 내용" }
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
              maxOutputTokens: 65536,
              temperature: 0.2,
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
            break;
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
