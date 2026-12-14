"use client";

import React, { useState, useMemo, useEffect } from "react";

const CATEGORIES = [
  "클라이언트 미팅",
  "내부 전략회의",
  "인터뷰/리서치",
  "강의/스터디",
  "개인 메모",
];

export default function TranscriptArchitectPage() {
  const [darkMode, setDarkMode] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 16));
  const [attendeesInput, setAttendeesInput] = useState("");
  const [project, setProject] = useState("");
  const [category, setCategory] = useState(CATEGORIES[1]);
  const [notionWorkPath, setNotionWorkPath] = useState("");
  const [gdriveUrl, setGdriveUrl] = useState("");

  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [notionToken, setNotionToken] = useState("");
  const [notionDatabaseId, setNotionDatabaseId] = useState("");
  const [showSettings, setShowSettings] = useState(false);

  const [loading, setLoading] = useState(false);
  const [savingNotion, setSavingNotion] = useState(false);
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

  const missingFields = useMemo(() => {
    const missing: string[] = [];
    if (!date.trim()) missing.push("일시");
    if (!project.trim()) missing.push("프로젝트/주제");
    if (!category.trim()) missing.push("자료 성격");
    if (!file && !rawText.trim()) missing.push("음성 파일 또는 초벌 텍스트");
    return missing;
  }, [date, project, category, file, rawText]);

  const resolvedAttendees = useMemo(() => {
    if (!result?.speakers) return attendeesInput;
    return result.speakers.map((s: any) => speakerMap[s.id] || s.label).join(", ");
  }, [result, speakerMap, attendeesInput]);

  const handleTranscribe = async () => {
    if (missingFields.length > 0) {
      setError(`필수 입력 항목을 먼저 채워주세요: ${missingFields.join(", ")}`);
      return;
    }
    setError("");
    setNotionPageUrl("");
    setLoading(true);
    try {
      const fd = new FormData();
      if (file) fd.append("file", file);
      if (rawText) fd.append("rawText", rawText);
      fd.append("date", date.replace("T", " "));
      fd.append("attendees", attendeesInput);
      fd.append("project", project);
      fd.append("category", category);
      fd.append("notionWorkPath", notionWorkPath);
      fd.append("gdriveUrl", gdriveUrl);
      if (geminiApiKey) fd.append("geminiApiKey", geminiApiKey);

      const res = await fetch("/api/transcribe", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "전사 실패");

      json.title = (json.title || "").replace(/\r?\n/g, " ").trim();
      json.subtitle = (json.subtitle || "").replace(/\r?\n/g, " ").trim();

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
- **분류 :** [${project}] | [${category}] | ${kw}
- **관련 노션 작업경로 :** ${notionWorkPath || "미입력"}
- **원본 파일 경로(GDrive) :** ${gdriveUrl || "미입력"}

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

  const handleSaveNotion = async () => {
    if (!result) return;
    setSavingNotion(true);
    setError("");
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: date.replace("T", " "),
          attendeesText: resolvedAttendees,
          project,
          category,
          gdriveUrl,
          notionWorkPath,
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
      setSavingNotion(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Global Nav */}
      <nav className="h-11 bg-black text-white px-6 flex items-center justify-between text-xs tracking-tight sticky top-0 z-50">
        <span className="font-semibold">Transcript Architect</span>
        <div className="flex items-center gap-4">
          <button
            onClick={() => setDarkMode(!darkMode)}
            className="text-zinc-300 hover:text-white transition"
          >
            {darkMode ? "라이트 모드" : "다크 모드"}
          </button>
          <button
            onClick={() => setShowSettings(!showSettings)}
            className="text-zinc-300 hover:text-white transition"
          >
            API 설정
          </button>
        </div>
      </nav>

      {/* Frosted Sub-Nav */}
      <header className="h-[52px] sticky top-11 z-40 px-6 flex items-center justify-between border-b border-black/10 dark:border-white/10 bg-[#f5f5f7]/80 dark:bg-[#1c1c1e]/80 backdrop-blur-xl">
        <span className="text-[21px] font-semibold tracking-tight">Archive Studio</span>
        <button
          onClick={handleTranscribe}
          disabled={loading}
          className="px-5 py-1.5 rounded-full bg-[#0066cc] text-white text-sm font-normal active:scale-95 transition disabled:opacity-50"
        >
          {loading ? "전사 진행 중..." : "전사 실행"}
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
                placeholder="ntn_... 또는 secret_..."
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

      {/* Tile 1: Input & Metadata */}
      <section className="w-full bg-white dark:bg-[#161618] py-16 px-6">
        <div className="max-w-[980px] mx-auto space-y-8">
          <div className="text-center space-y-2">
            <h1 className="text-[40px] md:text-[52px] font-semibold tracking-[-0.02em] leading-[1.08]">
              모든 대화를, 정밀한 기록으로.
            </h1>
            <p className="text-[21px] md:text-[24px] font-light text-[#7a7a7a] dark:text-[#a1a1a6]">
              원문 충실 전사, 실시간 화자 동기화, Notion 아카이빙까지 한 번에.
            </p>
          </div>

          <div className="p-6 rounded-[18px] bg-[#f5f5f7] dark:bg-[#252527] border border-[#e0e0e0] dark:border-white/10 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">일시 *</label>
                <input
                  type="datetime-local"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full px-4 py-2.5 text-[15px] rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">자료 성격 *</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-4 py-2.5 text-[15px] rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">프로젝트 / 주제 분류 *</label>
                <input
                  type="text"
                  value={project}
                  onChange={(e) => setProject(e.target.value)}
                  placeholder="예: 클래스원의원, 르샤인, 개인 북클럽 등"
                  className="w-full px-4 py-2.5 text-[15px] rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">참석 인원 (전사 후 Speaker Lock으로 일괄 수정 가능)</label>
                <input
                  type="text"
                  value={attendeesInput}
                  onChange={(e) => setAttendeesInput(e.target.value)}
                  placeholder="예: 김소망(차장), 황희진(매니저)"
                  className="w-full px-4 py-2.5 text-[15px] rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">관련된 노션 작업경로</label>
                <input
                  type="text"
                  value={notionWorkPath}
                  onChange={(e) => setNotionWorkPath(e.target.value)}
                  placeholder="예: 전략기획실 > 클래스원 > 2026 Q4 캠페인 또는 Notion URL"
                  className="w-full px-4 py-2.5 text-[15px] rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Google Drive 원본 파일 경로 / 링크</label>
                <input
                  type="text"
                  value={gdriveUrl}
                  onChange={(e) => setGdriveUrl(e.target.value)}
                  placeholder="https://drive.google.com/file/d/..."
                  className="w-full px-4 py-2.5 text-[15px] rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div>
                <label className="block text-xs font-semibold mb-1.5">음성 녹음 파일 (.m4a, .mp3, .wav)</label>
                <input
                  type="file"
                  accept="audio/*,.m4a,.mp3,.wav"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  className="w-full text-sm file:mr-3 file:py-2 file:px-4 file:rounded-full file:border-0 file:bg-[#0066cc] file:text-white file:text-xs cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">또는 초벌 STT 텍스트 직접 붙여넣기</label>
                <textarea
                  rows={2}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="클로바노트/Whisper 텍스트 붙여넣기..."
                  className="w-full px-4 py-2 text-sm rounded-lg bg-white dark:bg-[#161618] border border-[#e0e0e0] dark:border-white/15"
                />
              </div>
            </div>

            {error && <p className="text-sm text-red-500 font-medium">{error}</p>}

            <div className="flex justify-center pt-2">
              <button
                onClick={handleTranscribe}
                disabled={loading}
                className="px-7 py-3 rounded-full bg-[#0066cc] text-white text-[17px] font-normal active:scale-95 transition disabled:opacity-50"
              >
                {loading ? "오디오 정밀 분석 중..." : "전사 및 구조화 시작"}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Tile 2: Speaker Lock (Near-Black Tile) */}
      {result && (
        <section className="w-full bg-[#272729] text-white py-16 px-6">
          <div className="max-w-[980px] mx-auto space-y-6">
            <div className="text-center space-y-1">
              <h2 className="text-[32px] font-semibold tracking-tight">Speaker Lock</h2>
              <p className="text-[17px] text-[#cccccc]">
                화자 이름을 입력하면 상단 참석 인원, Action Item, 전체 전사본이 즉시 일괄 수정됩니다.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(result.speakers || []).map((spk: any) => (
                <div key={spk.id} className="p-5 rounded-[18px] bg-[#1d1d1f] border border-white/10 space-y-2">
                  <input
                    type="text"
                    value={speakerMap[spk.id] || ""}
                    onChange={(e) => setSpeakerMap({ ...speakerMap, [spk.id]: e.target.value })}
                    className="w-full px-4 py-2 text-[17px] font-semibold rounded-full bg-[#2a2a2c] text-white border border-white/15 focus:outline-none focus:border-[#2997ff]"
                  />
                  <p className="text-xs text-[#cccccc] truncate px-2">대표 발언: &ldquo;{spk.sampleQuote}&rdquo;</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Tile 3: Transcript Output (Parchment / Dark Surface) */}
      {result && (
        <section className="w-full bg-[#f5f5f7] dark:bg-[#1c1c1e] py-16 px-6 flex-1">
          <div className="max-w-[980px] mx-auto space-y-8">
            <div className="flex flex-wrap items-center justify-end gap-3">
              <button
                onClick={() => navigator.clipboard.writeText(generateMarkdown())}
                className="px-5 py-2.5 rounded-full border border-[#0066cc] text-[#0066cc] dark:text-[#2997ff] dark:border-[#2997ff] text-sm active:scale-95 transition"
              >
                마크다운 복사
              </button>
              <button
                onClick={handleSaveNotion}
                disabled={savingNotion}
                className="px-6 py-2.5 rounded-full bg-[#0066cc] text-white text-sm active:scale-95 transition disabled:opacity-50"
              >
                {savingNotion ? "Notion 전송 중..." : "Notion 아카이브 저장"}
              </button>
            </div>

            {notionPageUrl && (
              <div className="p-4 rounded-[18px] bg-white dark:bg-[#252527] border border-[#0066cc] text-sm">
                Notion 아카이브 저장 완료:{" "}
                <a href={notionPageUrl} target="_blank" rel="noreferrer" className="text-[#0066cc] dark:text-[#2997ff] underline font-semibold">
                  생성된 페이지 바로 열기
                </a>
              </div>
            )}

            <article className="p-8 md:p-10 rounded-[18px] bg-white dark:bg-[#252527] border border-[#e0e0e0] dark:border-white/10 space-y-6">
              <div className="text-sm text-[#7a7a7a] dark:text-[#a1a1a6] space-y-1 border-b border-[#e0e0e0] dark:border-white/10 pb-5">
                <p><strong className="text-[#1d1d1f] dark:text-white">일시 :</strong> {date.replace("T", " ")}</p>
                <p><strong className="text-[#1d1d1f] dark:text-white">참석 인원 :</strong> {resolvedAttendees}</p>
                <p>
                  <strong className="text-[#1d1d1f] dark:text-white">분류 :</strong> [{project}] | [{category}] |{" "}
                  {(result.keywords || []).map((k: string) => `#${k.replace(/^#/, "")}`).join(" ")}
                </p>
                <p><strong className="text-[#1d1d1f] dark:text-white">관련 노션 작업경로 :</strong> {notionWorkPath || "미입력"}</p>
                <p><strong className="text-[#1d1d1f] dark:text-white">원본 파일 경로(GDrive) :</strong> {gdriveUrl || "미입력"}</p>
              </div>

              <div className="space-y-2">
                <input
                  type="text"
                  value={result.title.replace(/\r?\n/g, " ")}
                  onChange={(e) => setResult({ ...result, title: e.target.value.replace(/\r?\n/g, " ") })}
                  className="w-full bg-transparent text-[28px] md:text-[34px] font-semibold tracking-tight leading-snug focus:outline-none border-b border-transparent focus:border-[#0066cc]"
                />
                <input
                  type="text"
                  value={result.subtitle.replace(/\r?\n/g, " ")}
                  onChange={(e) => setResult({ ...result, subtitle: e.target.value.replace(/\r?\n/g, " ") })}
                  className="w-full bg-transparent text-[19px] md:text-[21px] font-normal text-[#7a7a7a] dark:text-[#cccccc] leading-snug focus:outline-none border-b border-transparent focus:border-[#0066cc]"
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
