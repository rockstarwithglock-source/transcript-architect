import { NextRequest, NextResponse } from "next/server";
import { Client } from "@notionhq/client";

function chunkText(text: string, size = 1900): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) {
    chunks.push(text.slice(i, i + size));
  }
  return chunks.length ? chunks : [""];
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      date,
      attendeesText,
      project,
      category,
      gdriveUrl,
      notionWorkPath,
      data,
      speakerMap,
      notionToken,
      notionDatabaseId,
    } = body;

    const token = notionToken || process.env.NOTION_TOKEN;
    const dbId = notionDatabaseId || process.env.NOTION_DATABASE_ID;

    if (!token || !dbId) {
      return NextResponse.json(
        { error: "NOTION_TOKEN 또는 NOTION_DATABASE_ID가 설정되지 않았습니다." },
        { status: 400 }
      );
    }

    const notion = new Client({ auth: token });
    const resolveSpeaker = (id: string) => speakerMap?.[id] || id;

    const cleanTitle = (data.title || "무제 녹취록").replace(/\r?\n/g, " ").trim();
    const cleanSubtitle = (data.subtitle || "").replace(/\r?\n/g, " ").trim();

    const children: any[] = [
      {
        object: "block",
        type: "callout",
        callout: {
          rich_text: [
            {
              type: "text",
              text: {
                content: `일시: ${date} | 참석 인원: ${attendeesText} | 분류: ${project} (${category}) | 작업경로: ${notionWorkPath || "미입력"} | GDrive: ${gdriveUrl || "미입력"}`,
              },
            },
          ],
          icon: { emoji: "🎙️" },
        },
      },
      {
        object: "block",
        type: "heading_3",
        heading_3: { rich_text: [{ type: "text", text: { content: cleanSubtitle } }] },
      },
      { object: "block", type: "divider", divider: {} },
      {
        object: "block",
        type: "heading_2",
        heading_2: { rich_text: [{ type: "text", text: { content: "[요약본]" } }] },
      },
      {
        object: "block",
        type: "paragraph",
        paragraph: { rich_text: [{ type: "text", text: { content: data.summaryParagraph || "" } }] },
      },
      ...(data.summaryBullets || []).map((b: string) => ({
        object: "block",
        type: "bulleted_list_item",
        bulleted_list_item: { rich_text: [{ type: "text", text: { content: b } }] },
      })),
      {
        object: "block",
        type: "heading_3",
        heading_3: { rich_text: [{ type: "text", text: { content: "Action Item" } }] },
      },
      ...(data.actionItems || []).map((item: any) => ({
        object: "block",
        type: "to_do",
        to_do: {
          checked: false,
          rich_text: [
            {
              type: "text",
              text: { content: `[${resolveSpeaker(item.assignee) || item.assignee}] ${item.task} (기한: ${item.due})` },
            },
          ],
        },
      })),
      { object: "block", type: "divider", divider: {} },
      {
        object: "block",
        type: "heading_2",
        heading_2: { rich_text: [{ type: "text", text: { content: "[전사본]" } }] },
      },
    ];

    for (const sec of data.sections || []) {
      children.push({
        object: "block",
        type: "heading_3",
        heading_3: {
          rich_text: [
            { type: "text", text: { content: `${sec.index}. [${sec.timeRange}] ${sec.topic}` } },
          ],
        },
      });
      for (const utt of sec.utterances || []) {
        const spk = resolveSpeaker(utt.speakerId);
        const parts = chunkText(`${spk} : ${utt.text}`);
        for (const p of parts) {
          children.push({
            object: "block",
            type: "bulleted_list_item",
            bulleted_list_item: { rich_text: [{ type: "text", text: { content: p } }] },
          });
        }
      }
    }

    const firstBatch = children.slice(0, 100);
    const created: any = await notion.pages.create({
      parent: { database_id: dbId },
      properties: {
        제목: { title: [{ text: { content: cleanTitle } }] },
        프로젝트: { select: { name: project || "기타" } },
        자료성격: { select: { name: category || "개인 메모" } },
        참석인원: { rich_text: [{ text: { content: attendeesText || "" } }] },
        키워드: {
          multi_select: (data.keywords || []).slice(0, 5).map((k: string) => ({ name: k.replace(/^#/, "") })),
        },
        ...(notionWorkPath ? { 관련작업경로: { rich_text: [{ text: { content: notionWorkPath } }] } } : {}),
        ...(gdriveUrl ? { 원본파일링크: { url: gdriveUrl } } : {}),
      },
      children: firstBatch,
    });

    for (let i = 100; i < children.length; i += 100) {
      await notion.blocks.children.append({
        block_id: created.id,
        children: children.slice(i, i + 100),
      });
    }

    return NextResponse.json({ url: created.url, id: created.id });
  } catch (err: any) {
    console.error("Notion save error:", err);
    return NextResponse.json({ error: err.message || "Notion 저장 실패" }, { status: 500 });
  }
}
