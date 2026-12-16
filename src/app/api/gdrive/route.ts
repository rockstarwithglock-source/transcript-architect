import { NextRequest, NextResponse } from "next/server";

const FOLDER_MAP: Record<string, string> = {
  S: "S_영구보존",
  A: "A_1년보관",
  B: "B_6개월정리",
};

async function getAccessToken(): Promise<string> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("GDrive 환경변수(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN)가 누락되었습니다.");
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Google OAuth 토큰 갱신 실패: ${JSON.stringify(data)}`);
  }
  return data.access_token;
}

async function getOrCreateSubFolder(
  accessToken: string,
  parentFolderId: string,
  folderName: string
): Promise<string> {
  const q = encodeURIComponent(
    `'${parentFolderId}' in parents and name = '${folderName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  const searchData = await searchRes.json();
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0].id;
  }

  const createRes = await fetch("https://www.googleapis.com/drive/v3/files", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentFolderId],
    }),
  });
  const created = await createRes.json();
  if (!createRes.ok || !created.id) {
    throw new Error(`GDrive 하위 폴더(${folderName}) 생성 실패: ${JSON.stringify(created)}`);
  }
  return created.id;
}

// Step 1: 브라우저에서 직접 GDrive로 업로드할 수 있도록 Resumable Upload Session URL 발급 (4.5MB Vercel 제한 우회)
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action } = body;

    if (action === "finalize") {
      const { fileId } = body;
      const accessToken = await getAccessToken();

      // 링크가 있는 사용자 읽기 권한 부여
      await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          role: "reader",
          type: "anyone",
        }),
      });

      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${fileId}?fields=id,webViewLink`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      const meta = await metaRes.json();
      return NextResponse.json({
        fileId,
        webViewLink: meta.webViewLink || `https://drive.google.com/file/d/${fileId}/view`,
      });
    }

    const { fileName, mimeType, fileSize, retentionGrade, description } = body;
    const rootFolderId = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
    if (!rootFolderId) {
      return NextResponse.json({ error: "GOOGLE_DRIVE_ROOT_FOLDER_ID가 설정되지 않았습니다." }, { status: 400 });
    }

    const accessToken = await getAccessToken();
    const gradeKey = ["S", "A", "B"].includes(retentionGrade) ? retentionGrade : "B";
    const subFolderName = FOLDER_MAP[gradeKey];
    const targetFolderId = await getOrCreateSubFolder(accessToken, rootFolderId, subFolderName);

    const origin = req.headers.get("origin") || "https://transcript-architect.vercel.app";
    const initRes = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": mimeType || "audio/mp4",
          ...(fileSize ? { "X-Upload-Content-Length": String(fileSize) } : {}),
          Origin: origin,
        },
        body: JSON.stringify({
          name: fileName,
          parents: [targetFolderId],
          description: description || `보존등급: ${gradeKey}`,
        }),
      }
    );

    if (!initRes.ok) {
      const errText = await initRes.text();
      throw new Error(`GDrive 업로드 세션 생성 실패 (${initRes.status}): ${errText}`);
    }

    const uploadUrl = initRes.headers.get("location");
    if (!uploadUrl) {
      throw new Error("GDrive 업로드 Location URL을 받지 못했습니다.");
    }

    return NextResponse.json({
      uploadUrl,
      folderName: subFolderName,
      grade: gradeKey,
    });
  } catch (err: any) {
    console.error("GDrive API error:", err);
    return NextResponse.json({ error: err.message || "GDrive 연동 오류" }, { status: 500 });
  }
}
