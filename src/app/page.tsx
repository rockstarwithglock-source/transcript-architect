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

async function uploadToGeminiFilesDirect(file: File, apiKey: string): Promise<{ fileUri: string; mimeType: string }> {
  const mimeType = file.type || "audio/mp4";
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
  if (!uri) throw new Error("업로드된 파일 URI를 찾을 수 없습니다.");

  return { fileUri: uri, mimeType: fileInfo?.file?.mimeType || mimeType };
}

async function uploadToGoogleDriveDirect(
  file: File,
  retentionGrade: string,
  description: string
): Promise<{ webViewLink: string; folderName: string }> {
  const initRes = await fetch("/api/gdrive", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "init",
      fileName: file.name,
      mimeType: file.type || "audio/mp4",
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
      "Content-Type": file.type || "audio/mp4",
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
    setLoading(true);
    setLoadingStep("준비 중...");

    try {
      let res: Response;

      if (file) {
        setLoadingStep("1/2 오디오 파일 전송 중 (대용량 지원)...");
        let activeKey = geminiApiKey;
        if (!activeKey) {
          const tokenRes = await fetch("/api/upload-token", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          });
          const tokenJson = await tokenRes.json();
          if (!tokenRes.ok) throw new Error(tokenJson.error || "API 키 확인 실패");
          activeKey = tokenJson.apiKey;
        }

        const uploaded = await uploadToGeminiFilesDirect(file, activeKey);

        setLoadingStep("2/2 AI 정밀 전사 · 화자 분리 · 보존등급 산출 중...");
        res = await fetch("/api/transcribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileUri: uploaded.fileUri,
            fileMimeType: uploaded.mimeType,
            date: date.replace("T", " "),
            attendees: attendeesInput,
            mainAttr,
            subAttr,
            note,
            geminiApiKey: activeKey,
          }),
        });
      } else {
        setLoadingStep("텍스트 정밀 분석 · 자동 분류 · 보존등급 산출 중...");
        res = await fetch("/api/transcribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            rawText,
            date: date.replace("T", " "),
            attendees: attendeesInput,
            mainAttr,
            subAttr,
            note,
            geminiApiKey,
          }),
        });
      }

      const rawResponseText = await res.text();
      let json: any;
      try {
        json = JSON.parse(rawResponseText);
      } catch {
        throw new Error(`서버 응답 오류 (${res.status}): ${rawResponseText.slice(0, 140)}`);
      }

      if (!res.ok) throw new Error(json.error || "전사 실패");

      json.title = (json.title || "").replace(/\r?\n/g, " ").trim();
      json.subtitle = (json.subtitle || "").replace(/\r?\n/g, " ").trim();

      if (!mainAttr && json.detectedMainAttr) {
        setMainAttr(MAIN_ATTRIBUTES.includes(json.detectedMainAttr) ? json.detectedMainAttr : MAIN_ATTRIBUTES[0]);
      }
      if (!subAttr && json.detectedSubAttr) {
        setSubAttr(json.detectedSubAttr);
      }
      if (json.retentionGrade) {
        setRetentionGrade(json.retentionGrade);
      }

      setResult(json);
      const initialMap: Record<string, string> = {};
      (json.speakers || []).forEach((s: any) => {
        initialMap[s.id] = s.label;
      });
      setSpeakerMap(initialMap);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
      setLoadingStep("");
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

      // 1. 오디오 파일이 있고 자동 업로드가 켜져 있으면 GDrive 보존등급 폴더에 먼저 자동 적재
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

      // 2. 개인 Notion Master DB에 최종 저장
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
        return `#### ${sec.index}. [${sec.timeRange}] ${sec.topic}\n${utts}`;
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
        <span className="font-semibold">Transcript Architect</span>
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
          {loading ? loadingStep || "전사 진행 중..." : "전사 실행"}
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
              올리면 끝나는 단일 파이프라인.
            </h1>
            <p className="text-[19px] md:text-[21px] font-light text-[#7a7a7a] dark:text-[#a1a1a6]">
              전사 · 자동 분류 · 보존등급(S/A/B) 판정 · GDrive 등급별 적재 · 개인 Notion 아카이브까지.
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
                      : "핸드폰 · 맥북 녹음본 선택 (대용량 무제한 지원)"}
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
                <span>{showOptional ? "▼ 선택 힌트 닫기 (화자 · 주제 · 초벌 텍스트)" : "▶ 선택 힌트 입력 (화자 · 주제 · 초벌 텍스트 직접 붙여넣기)"}</span>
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

            {error && (
              <p className="text-sm text-red-500 font-medium break-all bg-red-500/10 p-3 rounded-lg">
                {error}
              </p>
            )}

            <div className="flex justify-center pt-1">
              <button
                onClick={handleTranscribe}
                disabled={loading}
                className="w-full sm:w-auto px-8 py-3 rounded-full bg-[#0066cc] text-white text-[17px] font-normal active:scale-95 transition disabled:opacity-50"
              >
                {loading ? loadingStep || "오디오 정밀 분석 중..." : "전사 · 자동 분류 · 보존등급 분석 시작"}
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
