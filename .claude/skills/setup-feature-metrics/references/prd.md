# PRD

How to read the feature's PRD at step 1 and write the brief into it at step 6. PRDs live in the Notion database **Plumber feature docs**.

## Access

Notion is reachable through the OGP Gateway MCP. Find the Notion tools with `portal_codemode_search`, then call them through `portal_codemode_execute`. Fetch a page before editing it. If no Notion tool is connected, render the brief in chat for the user to paste, and say so in the report.

| Object | ID |
| --- | --- |
| Database | `https://app.notion.com/p/43477dbba78881f1afb4de624e975672` |
| Data source | `collection://43477dbb-a788-819f-a134-000b83b10d8d` |
| Template "Feature name" | `43477dbb-a788-8148-8f9e-c035404c1d8d` |

## Step 1: read the PRD

When the user gives a PRD link, fetch the page. Use its Problem, Context and research, and Hypothesis sections to draft the target and pre-fill steps 2 and 4. A page outside Plumber feature docs, such as a design doc, is context only. Step 6 still creates a PRD and links that page as **Design**.

## Step 6: write the brief

Write only Part 1 of the approved plan, the brief.

- **PRD exists**: replace the page's **Success metrics** section with the brief. Leave every other section as it is. A page without that section gets it after **Overview**.
- **No PRD**: create a page in the data source from the template. Set the title to the problem the feature solves. Fill **Overview** with the context gathered in steps 1 and 2. Then write the brief into **Success metrics**. Template content arrives after a short delay, so fetch the page again before editing it.

Set these page properties from the plan: **Target segment**, **Rollout**, **Linear project**, **Area** and **Year / Q**. The decision date lives in the page body, not in a property. Add the PostHog dashboard and the Linear decision issue to the links table at the top once they exist. The template's empty link cells are `<td></td>`, so match that string when filling one.

Escape angle brackets as `\<` in Notion content. Notion drops an unescaped `<word>` as an unknown tag.
