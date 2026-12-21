"use client";

import React, { useState, useMemo, useEffect } from "react";

const MAIN_ATTRIBUTES = [
  "SC 프로젝트",
  "FMO 프로젝트",
  "개인일정",
  "통화",
];

const RETENTION_GRADES = [
  { value: "S", label: "S등급 · 영구보존 (S_영구보존)" },
  { value: "A", label: "A등급 · 1년보관 (A_1년보관)" },
  { value: "B", label: "B등급 · 6개월정리 (B_6개월정리)" },
];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function parseDateFromFilename(filename: string): string | null {
  const match = filename.match(/(\d{2})(\d{2})(\d{2})[_-](\d{2})(\d{2})/);
  if (!match) return null;
  const [, yy, mm, dd, hh, min] = match;
  const year = 2000 + parseInt(yy, 10);
  const month = parseInt(mm, 10);
  const day = parseInt(dd, 10);
  const hour = parseInt(hh, 10);
  const minute = parseInt(min, 10);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  return `${year}-${mm}-${dd}T${hh}:${min}`;
}

async function resolveAvailableModelsClient(apiKey: string): Promise<string[]> {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    );
    if (!res.ok) return ["gemini-3.5-flash", "gemini-3.5-flash-lite"];
    const data = await res.json();
    const names: string[] = (data.models || []).map((m: any) =>
      String(m.name || "").replace(/^models\//, "")
    );

    const exactOrder = [
      "gemini-3.5-flash",
      "gemini-3.5-flash-lite",
      "gemini-2.5-flash-lite",
    ];
    const matched = exactOrder.filter((target) => names.includes(target));
    return matched.length > 0 ? matched : ["gemini-3.5-flash", "gemini-3.5-flash-lite"];
  } catch {
    return ["gemini-3.5-flash", "gemini-3.5-flash-lite"];
  }
}

function normalizeAudioMimeType(file: File): string {
  const raw = (file.type || "").toLowerCase();
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  if (raw === "audio/x-m4a" || raw === "audio/m4a" || ext === "m4a") return "audio/mp4";
  if (raw === "audio/x-wav" || ext === "wav") return "audio/wav";
  if (raw === "audio/mpeg" || ext === "mp3") return "audio/mp3";
  if (ext === "ogg") return "audio/ogg";
  if (ext === "flac") return "audio/flac";
  return raw || "audio/mp4";
}

async function uploadToGeminiFilesDirect(
  file: File,
  apiKey: string,
  onStatus?: (msg: string) => void
): Promise<{ fileUri: string; mimeType: string }> {
  const mimeType = normalizeAudioMimeType(file);
  const startRes = await fetch(
    `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: {
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": String(file.size),
        "X-Goog-Upload-Header-Content-Type": mimeType,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ file: { display_name: file.name } }),
    }
  );

  if (!startRes.ok) {
    const errText = await startRes.text();
    throw new Error(`Gemini 파일 업로드 초기화 실패 (${startRes.status}): ${errText}`);
  }

  const uploadUrl = startRes.headers.get("x-goog-upload-url");
  if (!uploadUrl) throw new Error("업로드 URL을 받아오지 못했습니다.");

  const uploadRes = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "Content-Length": String(file.size),
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize",
    },
    body: file,
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`Gemini 파일 전송 실패 (${uploadRes.status}): ${errText}`);
  }

  const fileInfo = await uploadRes.json();
  const uri = fileInfo?.file?.uri;
  const resourceName = fileInfo?.file?.name;
  if (!uri) throw new Error("업로드된 파일 URI를 찾을 수 없습니다.");

  if (resourceName) {
    for (let i = 0; i < 20; i++) {
      const checkRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/${resourceName}?key=${encodeURIComponent(apiKey)}`
      );
      if (checkRes.ok) {
        const meta = await checkRes.json();
        if (meta.state === "ACTIVE") break;
        if (meta.state === "FAILED") throw new Error("Gemini 서버에서 오디오 인코딩에 실패했습니다.");
      }
      if (onStatus) onStatus(`오디오 파일 인덱싱 대기 중... (${i + 1}초)`);
      await sleep(1000);
    }
  }

  return { fileUri: uri, mimeType: fileInfo?.file?.mimeType || mimeType };
}

function parseStructuredMarkdown(md: string) {
  const getMeta = (key: string) => {
    const m = md.match(new RegExp(`^\[${key}\]\s*(.+)$`, "m"));
    return m ? m[1].trim() : "";
  };

  const detectedMainAttr = getMeta("ATTR") || "SC 프로젝트";
  const detectedSubAttr = getMeta("SUB_ATTR") || "";
  const rawGrade = getMeta("GRADE").toUpperCase();
  const retentionGrade = ["S", "A", "B"].includes(rawGrade) ? rawGrade : "A";
  const retentionReason = getMeta("GRADE_REASON") || "";
  const title = (getMeta("TITLE") || "무제 녹취록").replace(/\r?\n/g, " ").trim();
  const subtitle = (getMeta("SUBTITLE") || "").replace(/\r?\n/g, " ").trim();
  const keywordsRaw = getMeta("KEYWORDS");
  const keywords = keywordsRaw
    ? keywordsRaw
        .split(/[,\s]+/)
        .map((k) => k.replace(/^#/, "").trim())
        .filter(Boolean)
    : [];

  const summaryParaMatch = md.match(/\[SUMMARY_PARAGRAPH\]([\s\S]*?)(?=\[SUMMARY_BULLETS\]|\[ACTION_ITEMS\]|\[SPEAKERS\]|\[TRANSCRIPT\]|$)/);
  const summaryParagraph = summaryParaMatch ? summaryParaMatch[1].trim() : "";

  const bulletsMatch = md.match(/\[SUMMARY_BULLETS\]([\s\S]*?)(?=\[ACTION_ITEMS\]|\[SPEAKERS\]|\[TRANSCRIPT\]|$)/);
  const summaryBullets = bulletsMatch
    ? bulletsMatch[1]
        .split("\n")
        .map((l) => l.replace(/^[-*•]\s*/, "").trim())
        .filter(Boolean)
    : [];

  const actionsMatch = md.match(/\[ACTION_ITEMS\]([\s\S]*?)(?=\[SPEAKERS\]|\[TRANSCRIPT\]|$)/);
  const actionItems: { assignee: string; task: string; due: string }[] = [];
  if (actionsMatch) {
    for (const line of actionsMatch[1].split("\n")) {
      const clean = line.replace(/^[-*•]\s*/, "").trim();
      if (!clean) continue;
      const m = clean.match(/^\[([^\]]+)\]\s*(.+?)(?:\s*\|\s*(.+))?$/);
      if (m) {
        actionItems.push({
          assignee: m[1].trim(),
          task: m[2].trim(),
          due: (m[3] || "미정").trim(),
        });
      } else {
        actionItems.push({ assignee: "담당자", task: clean, due: "미정" });
      }
    }
  }

  const speakersMatch = md.match(/\[SPEAKERS\]([\s\S]*?)(?=\[TRANSCRIPT\]|$)/);
  const speakerLabelToId: Record<string, string> = {};
  const speakers: { id: string; label: string; sampleQuote: string }[] = [];
  if (speakersMatch) {
    let idx = 1;
    for (const line of speakersMatch[1].split("\n")) {
      const clean = line.replace(/^[-*•]\s*/, "").trim();
      if (!clean) continue;
      const parts = clean.split("|").map((p) => p.trim());
      if (parts.length >= 2) {
        const id = parts[0].startsWith("SPK_") ? parts[0] : `SPK_${idx}`;
        const label = parts[1];
        const sampleQuote = parts[2] || "";
        speakers.push({ id, label, sampleQuote });
        speakerLabelToId[id] = id;
        speakerLabelToId[label] = id;
        idx++;
      }
    }
  }

  const transcriptMatch = md.match(/\[TRANSCRIPT\]([\s\S]*)$/);
  const transcriptBody = transcriptMatch ? transcriptMatch[1].trim() : md;

  const sections: {
    index: string;
    timeRange: string;
    topic: string;
    utterances: { speakerId: string; text: string }[];
  }[] = [];

  let currentSec: {
    index: string;
    timeRange: string;
    topic: string;
    utterances: { speakerId: string; text: string }[];
  } | null = null;

  for (const rawLine of transcriptBody.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    const secMatch = line.match(/^#{2,4}\s*(\d+)[.)]?\s*\[([^\]]+)\]\s*(.+)$/);
    if (secMatch) {
      if (currentSec) sections.push(currentSec);
      currentSec = {
        index: secMatch[1].padStart(2, "0"),
        timeRange: secMatch[2].trim(),
        topic: secMatch[3].trim(),
        utterances: [],
      };
      continue;
    }

    const uttMatch = line.match(/^(?:[-*•]\s*)?(?:\*\*)?([^:*
]+?)(?:\*\*)?\s*:\s*(.+)$/);
    if (uttMatch) {
      if (!currentSec) {
        currentSec = { index: "01", timeRange: "00:00 ~ 종료", topic: "전체 대화 기록", utterances: [] };
      }
      const rawSpk = uttMatch[1].trim();
      const text = uttMatch[2].trim();
      let speakerId = speakerLabelToId[rawSpk];
      if (!speakerId) {
        const newId = `SPK_${speakers.length + 1}`;
        speakers.push({ id: newId, label: rawSpk, sampleQuote: text.slice(0, 60) });
        speakerLabelToId[rawSpk] = newId;
        speakerLabelToId[newId] = newId;
        speakerId = newId;
      }
      currentSec.utterances.push({ speakerId, text });
    } else if (currentSec && currentSec.utterances.length > 0) {
      currentSec.utterances[currentSec.utterances.length - 1].text += " " + line.replace(/^[-*•]\s*/, "");
    }
  }
  if (currentSec) sections.push(currentSec);

  return {
    detectedMainAttr,
    detectedSubAttr,
    retentionGrade,
    retentionReason,
    title,
    subtitle,
    keywords,
    summaryParagraph,
    summaryBullets,
    actionItems,
    speakers,
    sections,
  };
}

async function uploadToGoogleDriveDirect(
  file: File,
  retentionGrade: string,
  description: string
): Promise<{ webViewLink: string; folderName: string }> {
  const mimeType = normalizeAudioMimeType(file);
  const initRes = await fetch("/api/gdrive", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "init",
      fileName: file.name,
      mimeType,
      fileSize: file.size,
      retentionGrade,
      description,
    }),
  });
  const initJson = await initRes.json();
  if (!initRes.ok) throw new Error(initJson.error || "GDrive 업로드 초기화 실패");

  const putRes = await fetch(initJson.uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": mimeType,
    },
    body: file,
  });

  if (!putRes.ok) {
    const errText = await putRes.text();
    throw new Error(`GDrive 파일 전송 실패 (${putRes.status}): ${errText}`);
  }

  const uploadedData = await putRes.json();
  const fileId = uploadedData.id;
  if (!fileId) throw new Error("GDrive 파일 ID를 반환받지 못했습니다.");

  const finRes = await fetch("/api/gdrive", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "finalize", fileId }),
  });
  const finJson = await finRes.json();
  if (!finRes.ok) throw new Error(finJson.error || "GDrive 공유 권한 설정 실패");

  return {
    webViewLink: finJson.webViewLink,
    folderName: initJson.folderName,
  };
}

export default function TranscriptArchitectPage() {
  const [darkMode, setDarkMode] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 16));
  const [dateAutoDetected, setDateAutoDetected] = useState(false);

  const [showOptional, setShowOptional] = useState(false);
  const [attendeesInput, setAttendeesInput] = useState("");
  const [mainAttr, setMainAttr] = useState("");
  const [subAttr, setSubAttr] = useState("");
  const [retentionGrade, setRetentionGrade] = useState("A");
  const [note, setNote] = useState("");
  const [gdriveUrl, setGdriveUrl] = useState("");
  const [gdriveFolderSaved, setGdriveFolderSaved] = useState("");
  const [autoUploadGdrive, setAutoUploadGdrive] = useState(true);

  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [notionToken, setNotionToken] = useState("");
  const [notionDatabaseId, setNotionDatabaseId] = useState("");
  const [showSettings, setShowSettings] = useState(false);

  const [loading, setLoading] = useState(false);
  const [loadingStep, setLoadingStep] = useState("");
  const [streamingPreview, setStreamingPreview] = useState("");
  const [savingPipeline, setSavingPipeline] = useState(false);
  const [savingStep, setSavingStep] = useState("");
  const [error, setError] = useState("");
  const [notionPageUrl, setNotionPageUrl] = useState("");

  const [result, setResult] = useState<any>(null);
  const [speakerMap, setSpeakerMap] = useState<Record<string, string>>({});

  useEffect(() => {
    const saved = localStorage.getItem("ta_dark_mode");
    if (saved === "true") setDarkMode(true);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    localStorage.setItem("ta_dark_mode", String(darkMode));
  }, [darkMode]);

  const handleFileChange = (selected: File | null) => {
    setFile(selected);
    setDateAutoDetected(false);
    setGdriveUrl("");
    setGdriveFolderSaved("");
    if (selected) {
      const parsedFromName = parseDateFromFilename(selected.name);
      if (parsedFromName) {
        setDate(parsedFromName);
        setDateAutoDetected(true);
      } else if (selected.lastModified) {
        const d = new Date(selected.lastModified);
        const offset = d.getTimezoneOffset() * 60000;
        const localIso = new Date(d.getTime() - offset).toISOString().slice(0, 16);
        setDate(localIso);
        setDateAutoDetected(true);
      }
    }
  };

  const resolvedAttendees = useMemo(() => {
    if (!result?.speakers) return attendeesInput;
    return result.speakers.map((s: any) => speakerMap[s.id] || s.label).join(", ");
  }, [result, speakerMap, attendeesInput]);

  const handleTranscribe = async () => {
    if (!file && !rawText.trim()) {
      setError("음성 파일(.m4a, .mp3, .wav)을 선택하거나 초벌 텍스트를 입력하세요.");
      return;
    }
    setError("");
    setNotionPageUrl("");
    setStreamingPreview("");
    setLoading(true);
    setLoadingStep("API 연결 확인 중...");

    try {
      let activeKey = geminiApiKey.trim();
      if (!activeKey) {
        const tokenRes = await fetch("/api/upload-token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        const tokenJson = await tokenRes.json();
        if (!tokenRes.ok) throw new Error(tokenJson.error || "API 키 확인 실패");
        activeKey = tokenJson.apiKey.trim();
      }

      let uploaded: { fileUri: string; mimeType: string } | null = null;
      if (file) {
        setLoadingStep("1/2 오디오 파일 직접 전송 중 (대용량 지원)...");
        uploaded = await uploadToGeminiFilesDirect(file, activeKey, (msg) => setLoadingStep(msg));
      }

      setLoadingStep("2/2 고밀도 전문 전사 및 구조화 분석 중...");
      const candidateModels = await resolveAvailableModelsClient(activeKey);

      const promptText = `당신은 'Transcript Architect'입니다.
첨부된 녹음 파일(또는 초벌 텍스트)의 처음(00:00)부터 종료 시점까지 단 하나의 핵심 논점이나 발언도 임의로 생략·축약('...' 처리 절대 금지)하지 않고, 컨설팅 보고서 수준의 구조화된 요약과 전체 시간대별 정밀 전사본을 작성합니다.

[절대 준수 원칙]
1. **완전 전사 (No Truncation / No Skipping):** 오디오 시작부터 끝까지 전체 러닝타임을 빠짐없이 커버하세요. 대화를 몇 줄로 뭉뚱그리지 말고, 화자가 바뀔 때마다 실제 발언의 맥락, 수치(금액, 비율, 일정, 인원), 고유명사, 논거가 온전히 살아나도록 구어체 문장을 매끄럽게 정제해 기록하세요.
2. **화자 분리 정밀화:** 목소리 톤, 호칭, 역할을 구분해 SPK_1, SPK_2, SPK_3... 로 세분화하세요.
3. **고밀도 요약 & 주체별 Action Item:** 핵심 방향성, 타겟/수가 전략, 마케팅/채널 운영, 인력/프로세스 등 쟁점별 합의 사항(구체적 수치 필수 포함)과 주체별 실행 과제를 빠짐없이 정리하세요.
4. **엄격한 출력 태그 준수:** 아래 출력 포맷의 대괄호 태그([ATTR], [SUB_ATTR], [GRADE], [GRADE_REASON], [TITLE], [SUBTITLE], [KEYWORDS], [SUMMARY_PARAGRAPH], [SUMMARY_BULLETS], [ACTION_ITEMS], [SPEAKERS], [TRANSCRIPT])를 정확히 지켜 마크다운으로 출력하세요. JSON 코드블록은 쓰지 마세요.

[보존 등급(GRADE) 판정 기준]
- S : 계약/법무/재무/수수료 정책, 핵심 사업 전략, 주요 거래처·병원 공식 합의, 장기 자산 가치 기록
- A : 일반 프로젝트 진행 점검, 캠페인·콘텐츠 실무 회의, 정기 미팅
- B : 단순 일정 조율, 일회성 짧은 통화, 휘발성 개인 음성 메모, 테스트 녹음

[사용자 입력 힌트]
- 날짜/일시: ${date.replace("T", " ")}
- 속성 힌트: ${mainAttr || "자동 추론 (SC 프로젝트, FMO 프로젝트, 개인일정, 통화 중 택 1)"}
- 프로젝트 구분 힌트: ${subAttr || "자동 추론"}
- 참석 인원 힌트: ${attendeesInput || "자동 추론"}
- 비고 메모: ${note || "없음"}

[출력 포맷 - 반드시 이 태그 구조로 출력]
[ATTR] SC 프로젝트 | FMO 프로젝트 | 개인일정 | 통화 중 1개
[SUB_ATTR] 핵심 프로젝트 또는 주제명 (짧은 명사형)
[GRADE] S | A | B 중 1개
[GRADE_REASON] 보존 등급 판정 근거 1줄
[TITLE] [주제] 메인 타이틀 (줄바꿈 없는 한 줄)
[SUBTITLE] 핵심 의제 및 결론 한 줄 요약 (줄바꿈 없는 한 줄)
[KEYWORDS] 키워드1, 키워드2, 키워드3, 키워드4, 키워드5

[SUMMARY_PARAGRAPH]
전체 회의의 핵심 방향성, 합의된 수치/정책, 최종 결론을 담은 3~4문장 압축 보고

[SUMMARY_BULLETS]
- **[핵심 방향성]** 구체적 합의 내용 및 수치
- **[타겟/수가 전략]** 구체적 합의 내용 및 수치
- **[마케팅/채널 운영]** 구체적 합의 내용 및 수치
- **[인력/프로세스]** 구체적 합의 내용 및 수치

[ACTION_ITEMS]
- [담당 주체 또는 이름] 구체적 실행 과제 및 세부 조건 | 기한 또는 조건

[SPEAKERS]
- SPK_1 | 추정 이름 또는 역할 (예: 김소망, 병원 측 A 등) | 해당 화자의 대표 발언 1줄
- SPK_2 | 추정 이름 또는 역할 | 해당 화자의 대표 발언 1줄

[TRANSCRIPT]
### 01. [00:00 ~ 05:30] 구간별 소주제
- **SPK_1 :** 생략 없이 정제된 전체 발언 내용
- **SPK_2 :** 생략 없이 정제된 전체 발언 내용
`;

      const parts: any[] = [{ text: promptText }];
      if (uploaded) {
        parts.push({
          fileData: {
            fileUri: uploaded.fileUri,
            mimeType: uploaded.mimeType,
          },
        });
      } else {
        parts.push({ text: `초벌 텍스트:
${rawText}` });
      }

      let fullMarkdown = "";
      let lastError: any = null;

      for (const modelName of candidateModels) {
        try {
          let sec = 0;
          setLoadingStep(`AI 전사 중 (${modelName})... 0초 경과`);
          const timer = setInterval(() => {
            sec += 1;
            setLoadingStep(`AI 전사 중 (${modelName})... ${sec}초 경과`);
          }, 1000);

          let streamRes: Response;
          try {
            streamRes = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
                modelName
              )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(activeKey)}`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  contents: [{ parts }],
                  generationConfig: {
                    maxOutputTokens: 32768,
                    temperature: 0.2,
                  },
                }),
              }
            );
          } finally {
            clearInterval(timer);
          }

          if (!streamRes.ok) {
            const errText = await streamRes.text();
            throw new Error(`[${modelName} 오류 ${streamRes.status}] ${errText.slice(0, 260)}`);
          }

          const reader = streamRes.body?.getReader();
          if (!reader) throw new Error("스트림 리더 초기화 실패");

          const decoder = new TextDecoder("utf-8");
          let buffer = "";
          let collected = "";

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";

            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              const jsonStr = line.slice(6).trim();
              if (!jsonStr || jsonStr === "[DONE]") continue;
              try {
                const chunk = JSON.parse(jsonStr);
                const chunkText =
                  chunk?.candidates?.[0]?.content?.parts
                    ?.map((p: any) => p.text || "")
                    .join("") || "";
                if (chunkText) {
                  collected += chunkText;
                  setLoadingStep(`전사 수신 중 (${modelName})... ${collected.length.toLocaleString()}자 생성됨`);
                  setStreamingPreview(collected.slice(-320));
                }
              } catch {}
            }
          }

          if (!collected.trim()) {
            throw new Error(`[${modelName}] 빈 응답 반환`);
          }
          fullMarkdown = collected;
          break;
        } catch (e: any) {
          lastError = e;
          const msg = String(e?.message || "");
          if (
            msg.includes("400") ||
            msg.includes("404") ||
            msg.includes("503") ||
            msg.includes("429") ||
            msg.includes("overloaded")
          ) {
            setStreamingPreview(`전환 안내: ${msg}`);
            continue;
          }
          throw e;
        }
      }

      if (!fullMarkdown) {
        throw lastError || new Error("현재 사용 가능한 Gemini 모델 호출에 실패했습니다.");
      }

      const parsed = parseStructuredMarkdown(fullMarkdown);

      if (!mainAttr && parsed.detectedMainAttr) {
        setMainAttr(MAIN_ATTRIBUTES.includes(parsed.detectedMainAttr) ? parsed.detectedMainAttr : MAIN_ATTRIBUTES[0]);
      }
      if (!subAttr && parsed.detectedSubAttr) {
        setSubAttr(parsed.detectedSubAttr);
      }
      if (parsed.retentionGrade) {
        setRetentionGrade(parsed.retentionGrade);
      }

      setResult(parsed);
      const initialMap: Record<string, string> = {};
      (parsed.speakers || []).forEach((s: any) => {
        initialMap[s.id] = s.label;
      });
      setSpeakerMap(initialMap);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
      setLoadingStep("");
      setStreamingPreview("");
    }
  };

  const effectiveMainAttr = mainAttr || result?.detectedMainAttr || MAIN_ATTRIBUTES[0];
  const effectiveSubAttr = subAttr || result?.detectedSubAttr || "";

  const handleSinglePassArchive = async () => {
    if (!result) return;
    setSavingPipeline(true);
    setError("");
    try {
      let finalGdriveUrl = gdriveUrl;

      if (file && autoUploadGdrive && !finalGdriveUrl) {
        setSavingStep(`1/2 GDrive(${retentionGrade}등급 폴더) 오디오 업로드 중...`);
        const gdriveRes = await uploadToGoogleDriveDirect(
          file,
          retentionGrade,
          `[${effectiveMainAttr} > ${effectiveSubAttr || "일반"}] ${result.title}`
        );
        finalGdriveUrl = gdriveRes.webViewLink;
        setGdriveUrl(finalGdriveUrl);
        setGdriveFolderSaved(gdriveRes.folderName);
      }

      setSavingStep("2/2 개인 Notion 아카이브 DB 저장 중...");
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: date.replace("T", " "),
          attendeesText: resolvedAttendees,
          mainAttr: effectiveMainAttr,
          subAttr: effectiveSubAttr,
          retentionGrade,
          gdriveUrl: finalGdriveUrl,
          note,
          data: result,
          speakerMap,
          notionToken,
          notionDatabaseId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Notion 저장 실패");
      setNotionPageUrl(json.url);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSavingPipeline(false);
      setSavingStep("");
    }
  };

  const generateMarkdown = () => {
    if (!result) return "";
    const kw = (result.keywords || []).map((k: string) => (k.startsWith("#") ? k : `#${k}`)).join(" ");
    const bullets = (result.summaryBullets || []).map((b: string) => `  * ${b}`).join("\n");
    const actions = (result.actionItems || [])
      .map((a: any) => `  * [ ] **[${speakerMap[a.assignee] || a.assignee}]** ${a.task} (기한: ${a.due})`)
      .join("\n");
    const sections = (result.sections || [])
      .map((sec: any) => {
        const utts = (sec.utterances || [])
          .map((u: any) => `* **${speakerMap[u.speakerId] || u.speakerId} :** ${u.text}`)
          .join("\n");
        return `#### ${sec.index}. [${sec.timeRange}] ${sec.topic}
${utts}`;
      })
      .join("\n\n");

    return `- **일시 :** ${date.replace("T", " ")}
- **참석 인원 :** ${resolvedAttendees}
- **분류 :** [${effectiveMainAttr}] > [${effectiveSubAttr || "일반"}] | [보존등급: ${retentionGrade}] | ${kw}
- **원본 파일 경로(URL) :** ${gdriveUrl || "미입력"}
- **비고 :** ${note || "미입력"}

# **${result.title.replace(/\r?\n/g, " ")}**
### **${result.subtitle.replace(/\r?\n/g, " ")}**

---

### [요약본]
${result.summaryParagraph}

* **핵심 요약**
${bullets}

* **Action Item**
${actions}

---

### [전사본]

${sections}`;
  };

  return (
    <div className="min-h-screen flex flex-col">
      <nav className="h-11 bg-black text-white px-6 flex items-center justify-between text-xs tracking-tight sticky top-0 z-50">
        <span className="font-semibold">Audio Pipelines by Saul Kim</span>
        <div className="flex items-center gap-4">
          <button onClick={() => setDarkMode(!darkMode)} className="text-zinc-300 hover:text-white transition">
            {darkMode ? "라이트 모드" : "다크 모드"}
          </button>
          <button onClick={() => setShowSettings(!showSettings)} className="text-zinc-300 hover:text-white transition">
            API 설정
          </button>
        </div>
      </nav>

      <header className="h-[52px] sticky top-11 z-40 px-6 flex items-center justify-between border-b border-black/10 dark:border-white/10 bg-[#f5f5f7]/80 dark:bg-[#1c1c1e]/80 backdrop-blur-xl">
        <span className="text-[21px] font-semibold tracking-tight">Archive Studio</span>
        <button
          onClick={handleTranscribe}
          disabled={loading}
          className="px-5 py-1.5 rounded-full bg-[#0066cc] text-white text-sm font-normal active:scale-95 transition disabled:opacity-50"
        >
          {loading ? loadingStep || "전사 진행 중..." : "AUDIT NOW."}
        </button>
      </header>

      {showSettings && (
        <section className="w-full bg-[#f5f5f7] dark:bg-[#252527] border-b border-black/10 dark:border-white/10 py-6 px-6">
          <div className="max-w-[980px] mx-auto grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-[#7a7a7a] mb-1">GEMINI_API_KEY</label>
              <input
                type="password"
                value={geminiApiKey}
                onChange={(e) => setGeminiApiKey(e.target.value)}
                placeholder="서버 환경변수 미설정 시 입력"
                className="w-full px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
              />
            </div>
            <div>
              <label className="block text-xs text-[#7a7a7a] mb-1">NOTION_TOKEN</label>
              <input
                type="password"
                value={notionToken}
                onChange={(e) => setNotionToken(e.target.value)}
                placeholder="ntn_..."
                className="w-full px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
              />
            </div>
            <div>
              <label className="block text-xs text-[#7a7a7a] mb-1">NOTION_DATABASE_ID</label>
              <input
                type="text"
                value={notionDatabaseId}
                onChange={(e) => setNotionDatabaseId(e.target.value)}
                placeholder="32자리 DB ID"
                className="w-full px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
              />
            </div>
          </div>
        </section>
      )}

      {/* Tile 1: Single-Pass Drop Zone */}
      <section className="w-full bg-white dark:bg-[#161618] py-14 px-6">
        <div className="max-w-[760px] mx-auto space-y-7">
          <div className="text-center space-y-2">
            <h1 className="text-[36px] md:text-[48px] font-semibold tracking-[-0.02em] leading-[1.08]">
              Audio Pipelines by Saul Kim
            </h1>
            <p className="text-[19px] md:text-[21px] font-light text-[#7a7a7a] dark:text-[#a1a1a6]">
              브라우저 스트리밍 전사(무압축 전문) · 자동 분류 · GDrive 등급별 적재 · Notion 아카이브.
            </p>
          </div>

          <div className="p-6 md:p-8 rounded-[18px] bg-[#f5f5f7] dark:bg-[#252527] border border-[#e0e0e0] dark:border-white/10 space-y-5">
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold">음성 녹음 파일 (.m4a, .mp3, .wav)</p>
                  <p className="text-xs text-[#7a7a7a]">
                    {file
                      ? `${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB)`
                      : "핸드폰 · 맥북 녹음본 선택 (장시간 대용량 무제한 지원)"}
                  </p>
                </div>
                <label className="px-5 py-2 rounded-full bg-[#0066cc] text-white text-sm cursor-pointer active:scale-95 transition text-center shrink-0">
                  파일 선택
                  <input
                    type="file"
                    accept="audio/*,.m4a,.mp3,.wav"
                    onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </label>
              </div>

              {dateAutoDetected && (
                <p className="text-xs text-[#0066cc] dark:text-[#2997ff] px-1">
                  ✓ 파일 정보에서 녹음 일시({date.replace("T", " ")})가 자동 입력되었습니다.
                </p>
              )}
            </div>

            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowOptional(!showOptional)}
                className="text-xs font-semibold text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white flex items-center gap-1.5"
              >
                <span>{showOptional ? "▲ 드롭다운 닫기 (화자 · 주제 · 초벌 텍스트 입력)" : "▼ 드롭다운 (화자 · 주제 · 초벌 텍스트 입력)"}</span>
              </button>

              {showOptional && (
                <div className="mt-4 pt-4 border-t border-[#e0e0e0] dark:border-white/10 space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">날짜 / 일시</label>
                      <input
                        type="datetime-local"
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">속성 힌트 (미선택 시 AI 자동)</label>
                      <select
                        value={mainAttr}
                        onChange={(e) => setMainAttr(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                      >
                        <option value="">✨ AI 자동 분류</option>
                        {MAIN_ATTRIBUTES.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">프로젝트/주제 힌트</label>
                      <input
                        type="text"
                        value={subAttr}
                        onChange={(e) => setSubAttr(e.target.value)}
                        placeholder="예: 클래스원의원, 르샤인"
                        className="w-full px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">참석 화자 힌트</label>
                      <input
                        type="text"
                        value={attendeesInput}
                        onChange={(e) => setAttendeesInput(e.target.value)}
                        placeholder="예: 김소망, 황희진"
                        className="w-full px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">비고 메모</label>
                      <input
                        type="text"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="추가 메모 (선택)"
                        className="w-full px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">또는 초벌 STT 텍스트 직접 붙여넣기</label>
                    <textarea
                      rows={2}
                      value={rawText}
                      onChange={(e) => setRawText(e.target.value)}
                      placeholder="클로바노트/Whisper 텍스트 붙여넣기..."
                      className="w-full px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                    />
                  </div>
                </div>
              )}
            </div>

            {streamingPreview && (
              <div className="p-3 rounded-lg bg-black/5 dark:bg-white/5 text-xs text-[#7a7a7a] dark:text-[#a1a1a6] font-mono whitespace-pre-wrap max-h-28 overflow-hidden">
                {streamingPreview}
              </div>
            )}

            {error && (
              <p className="text-sm text-red-500 font-medium break-all bg-red-500/10 p-3 rounded-lg">
                {error}
              </p>
            )}

            <div className="flex justify-center pt-1">
              <button
                onClick={handleTranscribe}
                disabled={loading}
                className="w-full sm:w-auto px-8 py-3 rounded-full bg-[#0066cc] text-white text-[17px] font-medium tracking-wide active:scale-95 transition disabled:opacity-50"
              >
                {loading ? loadingStep || "오디오 정밀 전사 스트리밍 중..." : "AUDIT NOW."}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Tile 2: Auto Classification + Retention Grade + Speaker Lock */}
      {result && (
        <section className="w-full bg-[#272729] text-white py-14 px-6">
          <div className="max-w-[980px] mx-auto space-y-8">
            <div className="p-5 rounded-[18px] bg-[#1d1d1f] border border-white/10 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">AI 자동 분류 및 보존등급 판정</h2>
                {result.retentionReason && (
                  <span className="text-xs text-[#2997ff]">판정 사유: {result.retentionReason}</span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs text-[#cccccc] mb-1">날짜 / 일시</label>
                  <input
                    type="datetime-local"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg bg-[#2a2a2c] text-white border border-white/15"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#cccccc] mb-1">속성</label>
                  <select
                    value={effectiveMainAttr}
                    onChange={(e) => setMainAttr(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg bg-[#2a2a2c] text-white border border-white/15"
                  >
                    {MAIN_ATTRIBUTES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#cccccc] mb-1">프로젝트 구분</label>
                  <input
                    type="text"
                    value={effectiveSubAttr}
                    onChange={(e) => setSubAttr(e.target.value)}
                    placeholder="프로젝트명"
                    className="w-full px-3 py-2 text-sm rounded-lg bg-[#2a2a2c] text-white border border-white/15"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#cccccc] mb-1">보존등급 (GDrive 폴더 자동 분류)</label>
                  <select
                    value={retentionGrade}
                    onChange={(e) => setRetentionGrade(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg bg-[#2a2a2c] text-white border border-white/15"
                  >
                    {RETENTION_GRADES.map((g) => (
                      <option key={g.value} value={g.value}>{g.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {file && (
                <div className="pt-2 flex items-center justify-between text-xs text-[#cccccc] border-t border-white/10">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoUploadGdrive}
                      onChange={(e) => setAutoUploadGdrive(e.target.checked)}
                      className="rounded"
                    />
                    <span>저장 시 내 Google Drive <strong>[{retentionGrade}등급 폴더]</strong>에 원본 오디오 자동 업로드 후 링크 연결</span>
                  </label>
                </div>
              )}
            </div>

            <div className="space-y-4">
              <div className="text-center space-y-1">
                <h2 className="text-[28px] font-semibold tracking-tight">Speaker Lock</h2>
                <p className="text-[15px] text-[#cccccc]">
                  화자 이름을 입력하면 참석 인원, Action Item, 전체 전사본이 즉시 일괄 수정됩니다.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(result.speakers || []).map((spk: any) => (
                  <div key={spk.id} className="p-4 rounded-[18px] bg-[#1d1d1f] border border-white/10 space-y-2">
                    <input
                      type="text"
                      value={speakerMap[spk.id] || ""}
                      onChange={(e) => setSpeakerMap({ ...speakerMap, [spk.id]: e.target.value })}
                      className="w-full px-4 py-2 text-[16px] font-semibold rounded-full bg-[#2a2a2c] text-white border border-white/15 focus:outline-none focus:border-[#2997ff]"
                    />
                    <p className="text-xs text-[#cccccc] truncate px-2">대표 발언: &ldquo;{spk.sampleQuote}&rdquo;</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Tile 3: Output & One-Click GDrive + Notion Sync */}
      {result && (
        <section className="w-full bg-[#f5f5f7] dark:bg-[#1c1c1e] py-14 px-6 flex-1">
          <div className="max-w-[980px] mx-auto space-y-6">
            <div className="flex flex-wrap items-center justify-end gap-3">
              <button
                onClick={() => navigator.clipboard.writeText(generateMarkdown())}
                className="px-5 py-2.5 rounded-full border border-[#0066cc] text-[#0066cc] dark:text-[#2997ff] dark:border-[#2997ff] text-sm active:scale-95 transition"
              >
                마크다운 복사
              </button>
              <button
                onClick={handleSinglePassArchive}
                disabled={savingPipeline}
                className="px-6 py-2.5 rounded-full bg-[#0066cc] text-white text-sm active:scale-95 transition disabled:opacity-50"
              >
                {savingPipeline
                  ? savingStep || "저장 처리 중..."
                  : file && autoUploadGdrive
                  ? "GDrive 적재 + 개인 Notion 아카이브 저장"
                  : "개인 Notion 아카이브 저장"}
              </button>
            </div>

            {notionPageUrl && (
              <div className="p-4 rounded-[18px] bg-white dark:bg-[#252527] border border-[#0066cc] text-sm space-y-1">
                <p>
                  ✓ <strong>개인 Notion 아카이브 저장 완료:</strong>{" "}
                  <a href={notionPageUrl} target="_blank" rel="noreferrer" className="text-[#0066cc] dark:text-[#2997ff] underline font-semibold">
                    생성된 페이지 바로 열기
                  </a>
                </p>
                {gdriveUrl && (
                  <p className="text-xs text-[#7a7a7a]">
                    ✓ GDrive 적재 위치: <strong>{gdriveFolderSaved || `${retentionGrade}등급 폴더`}</strong> (링크 자동 연결됨)
                  </p>
                )}
              </div>
            )}

            <article className="p-6 md:p-10 rounded-[18px] bg-white dark:bg-[#252527] border border-[#e0e0e0] dark:border-white/10 space-y-6">
              <div className="text-sm text-[#7a7a7a] dark:text-[#a1a1a6] space-y-1 border-b border-[#e0e0e0] dark:border-white/10 pb-5">
                <p><strong className="text-[#1d1d1f] dark:text-white">일시 :</strong> {date.replace("T", " ")}</p>
                <p><strong className="text-[#1d1d1f] dark:text-white">참석 인원 :</strong> {resolvedAttendees}</p>
                <p>
                  <strong className="text-[#1d1d1f] dark:text-white">분류 :</strong> [{effectiveMainAttr}] &gt; [{effectiveSubAttr || "일반"}] | [보존등급: {retentionGrade}] |{" "}
                  {(result.keywords || []).map((k: string) => `#${k.replace(/^#/, "")}`).join(" ")}
                </p>
                {gdriveUrl && <p><strong className="text-[#1d1d1f] dark:text-white">GDrive 원본 URL :</strong> {gdriveUrl}</p>}
              </div>

              <div className="space-y-2">
                <input
                  type="text"
                  value={result.title.replace(/\r?\n/g, " ")}
                  onChange={(e) => setResult({ ...result, title: e.target.value.replace(/\r?\n/g, " ") })}
                  className="w-full bg-transparent text-[26px] md:text-[32px] font-semibold tracking-tight leading-snug focus:outline-none border-b border-transparent focus:border-[#0066cc]"
                />
                <input
                  type="text"
                  value={result.subtitle.replace(/\r?\n/g, " ")}
                  onChange={(e) => setResult({ ...result, subtitle: e.target.value.replace(/\r?\n/g, " ") })}
                  className="w-full bg-transparent text-[18px] md:text-[20px] font-normal text-[#7a7a7a] dark:text-[#cccccc] leading-snug focus:outline-none border-b border-transparent focus:border-[#0066cc]"
                />
              </div>

              <div className="space-y-3 pt-4 border-t border-[#e0e0e0] dark:border-white/10">
                <h3 className="text-lg font-semibold">[요약본]</h3>
                <p className="text-[17px] leading-[1.5]">{result.summaryParagraph}</p>
                <ul className="list-disc pl-5 text-[17px] leading-[1.5] space-y-1">
                  {(result.summaryBullets || []).map((b: string, i: number) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>

                <div className="pt-3">
                  <h4 className="text-sm font-semibold text-[#7a7a7a] mb-2">Action Item</h4>
                  <ul className="space-y-1.5 text-[17px]">
                    {(result.actionItems || []).map((a: any, i: number) => (
                      <li key={i}>
                        ☐ <strong>[{speakerMap[a.assignee] || a.assignee}]</strong> {a.task}{" "}
                        <span className="text-sm text-[#7a7a7a]">(기한: {a.due})</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="space-y-6 pt-4 border-t border-[#e0e0e0] dark:border-white/10">
                <h3 className="text-lg font-semibold">[전사본]</h3>
                {(result.sections || []).map((sec: any) => (
                  <div key={sec.index} className="space-y-2.5">
                    <h4 className="text-[18px] font-semibold">
                      {sec.index}. [{sec.timeRange}] {sec.topic}
                    </h4>
                    <ul className="space-y-2 text-[17px] leading-[1.55]">
                      {(sec.utterances || []).map((u: any, idx: number) => (
                        <li key={idx}>
                          <strong>{speakerMap[u.speakerId] || u.speakerId} :</strong> {u.text}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </article>
          </div>
        </section>
      )}
    </div>
  );
}
