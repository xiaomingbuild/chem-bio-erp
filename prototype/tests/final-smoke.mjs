import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const baseUrl = process.env.CB_QA_URL || "http://127.0.0.1:4174";
const outputPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../qa/final-build-smoke.json");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
const checks = [];
page.on("pageerror", error => errors.push(error.message));

async function open(route, heading) {
  await page.goto(`${baseUrl}/${route}`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: heading }).waitFor();
  await page.waitForFunction(() => !document.body.innerText.includes("正在读取本地业务数据"));
  await assertNoOverflow(route);
}

async function assertNoOverflow(route) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  if (overflow) throw new Error(`${route} has horizontal overflow at 1440px`);
}

try {
  await open("#/HOME/L", "待办与需关注事项");
  checks.push("1440px 工作台加载");

  await page.getByText("经营驾驶舱", { exact: true }).first().click();
  await page.getByRole("heading", { name: "经营驾驶舱" }).waitFor();
  await page.getByText("收入确认净额 · 近六个月", { exact: true }).waitFor();
  await assertNoOverflow("#/DASH");
  checks.push("工作台导航到驾驶舱且图表数据就绪");

  await page.getByRole("button", { name: "查看工单" }).click();
  await page.locator('[data-page-id="P-PLAN-D"]').waitFor();
  if (!page.url().includes("PLAN-202609-0001")) throw new Error("驾驶舱未下钻到对应工单");
  await assertNoOverflow("工单详情");
  checks.push("驾驶舱指标下钻到来源工单");

  await open("#/RD/L", "研发项目");
  await page.getByRole("row").filter({ hasText: "RD-202609-0001" }).getByRole("button", { name: "查看" }).click();
  await page.locator('[data-page-id="P-RD-D"]').waitFor();
  if (!page.url().includes("RD-202609-0001")) throw new Error("研发台账未定位到对应项目详情");
  await assertNoOverflow("研发项目详情");
  checks.push("研发台账打开对应项目详情");

  if (errors.length) throw new Error(errors.join("; "));
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify({ status: "PASS", viewport: "1440x1000 desktop", checks, errors }, null, 2));
  console.log(`PASS desktop build smoke: ${checks.join("; ")}`);
} finally {
  await browser.close();
}
