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

function parseStructuredMarkdown(md: string) {
  const getMeta = (key: string) => {
    const m = md.match(new RegExp(`^\\[${key}\\]\\s*(.+)$`, "m"));
    return m ? m[1].trim() : "";
