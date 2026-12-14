import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const rawText = formData.get("rawText") as string | null;
    const date = (formData.get("date") as string) || "";
    const attendees = (formData.get("attendees") as string) || "";
    const project = (formData.get("project") as string) || "";
    const category = (formData.get("category") as string) || "";
    const gdriveUrl = (formData.get("gdriveUrl") as string) || "";
    const notionWorkPath = (formData.get("notionWorkPath") as string) || "";
    const customApiKey = (formData.get("geminiApiKey") as string) || process.env.GEMINI_API_KEY;

    if (!customApiKey) {
      return NextResponse.json({ error: "GEMINI_API_KEY가 설정되지 않았습니다." }, { status: 400 });
    }

    const genAI = new GoogleGenerativeAI(customApiKey);
    const model = genAI.getGenerativeModel({
      model: "gemini-2.5-flash",
      generationConfig: {
        responseMimeType: "application/json",
      },
    });

    const systemPrompt = `당신은 'Transcript Architect'입니다.
업무 회의부터 개인 메모, 인터뷰, 강의까지 모든 녹취본 또는 초벌 STT 텍스트를 원문 그대로(절대 마스킹 금지: 숫자, 금액, 연락처, 고유명사, 민감정보 보존) 정밀 전사하고 구조화합니다.
주의: title과 subtitle에는 절대로 줄바꿈(\n)을 넣지 말고 한 줄 문장으로 작성하세요.

[입력 메타데이터]
- 일시: ${date}
- 참석 인원 힌트: ${attendees || "미지정 (대화 맥락으로 화자1, 화자2 구분)"}
- 프로젝트/주제: ${project}
- 자료 성격: ${category}
- GDrive 경로: ${gdriveUrl}
- 관련 노션 작업경로: ${notionWorkPath}

[출력 JSON 스키마 - 반드시 이 구조로만 응답]
{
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

    let result;
    if (file && file.size > 0) {
      const arrayBuffer = await file.arrayBuffer();
      const base64Data = Buffer.from(arrayBuffer).toString("base64");
      result = await model.generateContent([
        systemPrompt,
        {
          inlineData: {
            data: base64Data,
            mimeType: file.type || "audio/mp4",
          },
        },
      ]);
    } else if (rawText) {
      result = await model.generateContent([systemPrompt, `초벌 텍스트:\n${rawText}`]);
    } else {
      return NextResponse.json({ error: "오디오 파일 또는 텍스트를 업로드하세요." }, { status: 400 });
    }

    const parsed = JSON.parse(result.response.text());
    if (parsed.title) parsed.title = parsed.title.replace(/\r?\n/g, " ").trim();
    if (parsed.subtitle) parsed.subtitle = parsed.subtitle.replace(/\r?\n/g, " ").trim();
    return NextResponse.json(parsed);
  } catch (err: any) {
    console.error("Transcribe error:", err);
    return NextResponse.json({ error: err.message || "전사 처리 중 오류가 발생했습니다." }, { status: 500 });
  }
}
