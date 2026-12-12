import { expect, test } from "@playwright/test";

const racketSlug = "vot-cau-long-yonex-astrox-10";

test("advisor aligns catalog specifications and retries feedback on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ai-advisor");
  const requestId = "123e4567-e89b-42d3-a456-426614174000";
  const feedbackToken = "a".repeat(64);
  const source = {
    productId: "a", slug: racketSlug, path: `/products/${racketSlug}`,
    sourceUrl: `/products/${racketSlug}`, name: "Vợt A",
    liveVariants: [{ sku: "A", effectivePrice: 900000, stock: 2 }],
    specifications: [
      { key: "maxTension", label: "Mức căng tối đa", value: 28, unit: "lbs" },
      { key: "shaftFlex", label: "Độ cứng thân vợt", value: "Cứng", unit: "" },
    ],
  };
  await page.route("**/api/rag/chat", (route) => route.fulfill({ json: {
    success: true, data: { requestId, feedbackToken, answer: "So sánh hai vợt.",
      citedProducts: [source, { ...source, productId: "b", name: "Vợt B", specifications: [
        { key: "maxTension", label: "Mức căng", value: 26, unit: "lbs" },
      ] }], needsClarification: false, missingFields: [] },
  } }));
  const votes: unknown[] = [];
  await page.route("**/api/rag/feedback", async (route) => {
    votes.push(route.request().postDataJSON());
    await route.fulfill({ status: votes.length === 1 ? 503 : 204 });
  });

  const input = page.locator(".advisor-composer textarea");
  await input.fill("So sánh hai vợt theo thông số");
  await input.press("Enter");
  const table = page.getByRole("table", { name: "Thông số theo từng sản phẩm" });
  const tension = table.getByRole("row").filter({ hasText: "Mức căng tối đa" });
  await expect(tension.getByRole("cell")).toHaveText(["28 lbs", "26 lbs"]);
  await expect(table.getByRole("row").filter({ hasText: "Độ cứng thân vợt" }).getByRole("cell"))
    .toHaveText(["Cứng", "Chưa có dữ liệu"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

  const helpful = page.getByRole("button", { name: "Hữu ích", exact: true });
  const notHelpful = page.getByRole("button", { name: "Không hữu ích", exact: true });
  await helpful.click();
  await expect(page.getByText("Chưa gửi được phản hồi. Bạn có thể thử lại.")).toBeVisible();
  await notHelpful.click();
  await expect(page.getByText("Đã ghi nhận phản hồi.")).toBeVisible();
  await expect(notHelpful).toHaveAttribute("aria-pressed", "true");
  await expect(helpful).toBeDisabled();
  await expect(notHelpful).toBeDisabled();
  expect(votes).toEqual([
    { requestId, token: feedbackToken, rating: "helpful" },
    { requestId, token: feedbackToken, rating: "not_helpful" },
  ]);
});

test("chatbot shows sources, compares products, and selects a live SKU", async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto("/ai-advisor");

  const input = page.getByPlaceholder("Ví dụ: Tôi mới chơi, ngân sách 2 triệu, cần vợt dễ đánh");
  await input.fill("So sánh độ cứng của Astrox 100ZZ và Arcsaber 7 Play");
  const chatResponse = page.waitForResponse((response) =>
    response.url().includes("/api/rag/chat") && response.request().method() === "POST",
    { timeout: 125_000 },
  );
  await input.press("Enter");
  expect((await chatResponse).status()).toBe(200);

  await expect(page.getByRole("region", { name: /So sánh 2 sản phẩm/ })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "Độ cứng thân vợt" });
  const stiffness = await row.getByRole("cell").allTextContents();
  expect(stiffness.sort()).toEqual(["Cứng", "Trung bình"]);
  const firstSource = page.locator(".advisor-cited-product-card").first();
  await expect(firstSource).toBeVisible();
  await firstSource.getByRole("button", { name: "Chọn SKU" }).click();

  const skuSelect = firstSource.getByRole("combobox", { name: /SKU của/ });
  await expect(skuSelect).toBeVisible();
  await skuSelect.click();
  await skuSelect.press("ArrowDown");
  await skuSelect.press("Enter");

  const addToCart = firstSource.getByRole("button", { name: "Thêm vào giỏ" });
  await expect(addToCart).toBeEnabled();
  await addToCart.click();
  await expect(firstSource.getByText("Đã thêm 1 sản phẩm vào giỏ.")).toBeVisible();

  const feedbackResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/rag/feedback") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Hữu ích", exact: true }).click();
  expect((await feedbackResponse).status()).toBe(204);
  await expect(page.getByText("Đã ghi nhận phản hồi.")).toBeVisible();
});

test("chat keeps outgoing questions and long generated history within API limits", async ({ page }) => {
  await page.goto("/ai-advisor");
  const messages: { message: string; history: { role: string; content: string }[] }[] = [];
  const longAnswer = "Dữ kiện catalog. ".repeat(100).trim();
  await page.route("**/api/rag/chat", (route) => {
    messages.push(route.request().postDataJSON());
    return route.fulfill({ json: {
      success: true, data: { answer: longAnswer, citedProducts: [], needsClarification: false, missingFields: [] },
    } });
  });
  const input = page.locator(".advisor-composer textarea");
  await input.fill("x".repeat(1200));
  await expect(input).toHaveValue("x".repeat(1000));
  await input.press("Enter");
  await expect(page.getByText(longAnswer, { exact: true })).toBeVisible();
  await expect(input).toBeEnabled();
  await input.fill("Có thêm thông tin không?");
  await input.press("Enter");
  await expect(page.getByText(longAnswer, { exact: true })).toHaveCount(2);
  expect(messages[0].message).toHaveLength(1000);
  expect(messages[1].history.at(-1)).toEqual({ role: "assistant", content: longAnswer.slice(0, 1000) });
});

test("chatbot applies a lower follow-up budget and returns no sources outside its scope", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/ai-advisor");
  const input = page.locator(".advisor-composer textarea");
  async function ask(question: string) {
    await input.fill(question);
    const response = page.waitForResponse((result) =>
      result.url().endsWith("/api/rag/chat") && result.request().method() === "POST", { timeout: 125_000 });
    await input.press("Enter");
    const result = await response;
    expect(result.status()).toBe(200);
    const { data } = await result.json();
    await expect(page.locator(".advisor-message.assistant").last().locator("p")).toHaveText(data.answer);
    return data;
  }

  const first = await ask("Tìm vợt Yonex dưới 2 triệu");
  expect(first.citedProducts.length).toBeGreaterThan(0);
  const lower = await ask("Dưới 1 nghìn đồng thì sao?");
  expect(lower.filters.maxPrice).toBe(1000);
  expect(lower.citedProducts).toEqual([]);
  const lastReply = page.locator(".advisor-message.assistant").last();
  const vote = page.waitForResponse((response) => response.url().endsWith("/api/rag/feedback"));
  await lastReply.getByRole("button", { name: "Không hữu ích", exact: true }).click();
  expect((await vote).status()).toBe(204);
  await expect(lastReply.getByText("Đã ghi nhận phản hồi.")).toBeVisible();

  const outside = await ask("Thủ đô của Pháp là gì?");
  expect(outside.citedProducts).toEqual([]);
  expect(outside.needsClarification).toBe(true);
});

test("chatbot cancels a slow response and allows the next question", async ({ page }) => {
  await page.goto("/ai-advisor");
  const input = page.locator(".advisor-composer textarea");
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/rag/chat", async (route) => {
    if (route.request().postDataJSON().message === "Câu hỏi chậm") {
      await wait;
      await route.abort().catch(() => {});
      return;
    }
    await route.fulfill({ json: {
      success: true, data: { answer: "Đã nhận câu hỏi tiếp theo.", citedProducts: [], needsClarification: false, missingFields: [] },
    } });
  });
  try {
    await input.fill("Câu hỏi chậm");
    await input.press("Enter");
    await page.getByRole("button", { name: "Hủy yêu cầu" }).click();
    await expect(page.getByText(/Đang phân tích câu hỏi/)).toHaveCount(0);
    await expect(page.getByText("Không gửi được câu hỏi")).toHaveCount(0);
  } finally {
    release();
  }
  await input.fill("Câu hỏi tiếp theo");
  await input.press("Enter");
  await expect(page.getByText("Đã nhận câu hỏi tiếp theo.")).toBeVisible();
});

test("bag suggestion returns only bag product sources", async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto("/ai-advisor");

  const bagSuggestion = "Cần túi 2 vợt có ngăn giày, khoảng 1,5 triệu.";
  const chatResponse = page.waitForResponse((response) =>
    response.url().includes("/api/rag/chat") && response.request().method() === "POST",
    { timeout: 125_000 },
  );
  await page.getByRole("button", { name: bagSuggestion }).click();
  expect((await chatResponse).status()).toBe(200);

  const sources = page.locator(".advisor-cited-product-card");
  await expect(sources.first()).toBeVisible();
  await expect(sources).toHaveCount(2);
  for (const text of await sources.allTextContents()) {
    expect(text).toContain("Túi cầu lông");
    expect(text).not.toContain("Vợt cầu lông");
  }
});

test("customer can complete an order and receives protected session cookies", async ({ page }) => {
  const unique = Date.now().toString();
  const email = `e2e-${unique}@example.test`;
  const phone = `097${unique.slice(-7)}`;

  await page.goto(`/products/${racketSlug}`);
  await expect(page.getByRole("heading", { name: "Vợt cầu lông Yonex Astrox 10", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Thêm vào giỏ hàng" }).click();

  await page.goto("/checkout");
  await expect(page.getByRole("heading", { name: "Đăng nhập tài khoản" })).toBeVisible();
  await page.getByRole("link", { name: "Đăng ký", exact: true }).click();

  await page.getByLabel("Họ và tên").fill("Khách kiểm thử E2E");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Số điện thoại").fill(phone);
  await page.getByLabel("Mật khẩu", { exact: true }).fill("E2ePass2026");
  await page.getByLabel("Nhập lại mật khẩu").fill("E2ePass2026");
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(page).toHaveURL(/\/account$/);

  const cookies = await page.context().cookies();
  for (const cookieName of ["customerAccessToken", "customerRefreshToken"]) {
    const cookie = cookies.find((entry) => entry.name === cookieName);
    expect(cookie, `${cookieName} must be set`).toBeTruthy();
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("Lax");
  }

  await page.goto("/checkout");
  await expect(page.getByRole("heading", { name: "Hoàn tất thông tin đặt hàng" })).toBeVisible();
  await page.getByLabel("Họ và tên").fill("Khách kiểm thử E2E");
  await page.getByLabel("Số điện thoại").fill(phone);
  await page.getByLabel("Email (không bắt buộc)").fill(email);
  await page.getByLabel("Địa chỉ nhận hàng").fill("123 Đường Kiểm Thử, Phường 1, Quận 1, TP Hồ Chí Minh");
  await page.getByRole("button", { name: "Kiểm tra đơn hàng" }).click();
  await expect(page.getByText("Sẵn sàng tạo đơn hàng")).toBeVisible();

  const orderResponse = page.waitForResponse((response) =>
    response.url().includes("/api/customer/orders") && response.request().method() === "POST" && response.status() === 201,
  );
  await page.getByRole("button", { name: "Xác nhận đặt hàng" }).click();
  await orderResponse;
  await expect(page).toHaveURL(/\/order-success\//);
  await expect(page.getByText("Đặt hàng thành công!", { exact: true })).toBeVisible();
});

test("chat retries a failed question only when idle and replaces its error", async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto("/ai-advisor");
  await page.route("**/api/rag/chat", (route) => route.abort("connectionrefused"));

  const input = page.getByPlaceholder("Ví dụ: Tôi mới chơi, ngân sách 2 triệu, cần vợt dễ đánh");
  await input.fill("Tìm vợt Yonex dưới 1,5 triệu");
  await input.press("Enter");
  await expect(page.getByText("Không gửi được câu hỏi")).toBeVisible();
  await expect(page.getByText("Không thể kết nối đến trợ lý. Hãy kiểm tra mạng rồi thử lại.")).toBeVisible();

  await page.unroute("**/api/rag/chat");
  const retryButton = page.getByRole("button", { name: "Thử lại" });
  const followUp = "Cho tôi xem thêm lựa chọn khác.";
  const followUpAnswer = "Bạn có thể cho biết thêm ngân sách.";
  let releaseFollowUp!: () => void;
  const allowFollowUp = new Promise<void>((resolve) => {
    releaseFollowUp = resolve;
  });
  await page.route("**/api/rag/chat", async (route) => {
    if (route.request().postDataJSON().message !== followUp) {
      await route.continue();
      return;
    }
    await allowFollowUp;
    await route.fulfill({
      json: {
        success: true,
        data: {
          requestId: "pending-follow-up-test",
          answer: followUpAnswer,
          citedProducts: [],
          needsClarification: true,
          missingFields: ["budget"],
        },
      },
    });
  });

  try {
    await input.fill(followUp);
    await input.press("Enter");
    await expect(page.getByText(/Đang phân tích câu hỏi/)).toBeVisible();
    await expect(retryButton).toBeDisabled();
  } finally {
    releaseFollowUp();
  }
  await expect(page.getByText(followUpAnswer, { exact: true })).toBeVisible();
  await expect(retryButton).toBeEnabled();

  const retryResponse = page.waitForResponse((response) =>
    response.url().includes("/api/rag/chat") && response.request().method() === "POST",
    { timeout: 125_000 },
  );
  await retryButton.click();
  const result = await retryResponse;
  expect(result.status()).toBe(200);
  const { data } = await result.json();
  const replies = page.locator(".advisor-message.assistant");
  await expect(replies.nth(1).locator("p")).toHaveText(data.answer);
  await expect(replies.last().locator("p")).toHaveText(followUpAnswer);
  await expect(page.getByText("Không gửi được câu hỏi")).toHaveCount(0);
  await expect(retryButton).toHaveCount(0);
});

test("advisor remains usable at desktop and mobile widths", async ({ page }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/ai-advisor", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Tư vấn dụng cụ cầu lông" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByPlaceholder("Ví dụ: Tôi mới chơi, ngân sách 2 triệu, cần vợt dễ đánh")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  }
});

test("API permits the configured frontend origin and credentials", async ({ request }) => {
  const origin = "http://localhost:5173";
  const health = await request.get("http://localhost:5000/api/health", { headers: { Origin: origin } });
  expect(health.status()).toBe(200);
  expect(health.headers()["access-control-allow-origin"]).toBe(origin);
  expect(health.headers()["access-control-allow-credentials"]).toBe("true");

  const preflight = await request.fetch("http://localhost:5000/api/rag/chat", {
    method: "OPTIONS",
    headers: { Origin: origin, "Access-Control-Request-Method": "POST" },
  });
  expect(preflight.status()).toBe(204);
  expect(preflight.headers()["access-control-allow-origin"]).toBe(origin);
  expect(preflight.headers()["access-control-allow-credentials"]).toBe("true");

  const untrusted = await request.get("http://localhost:5000/api/health", {
    headers: { Origin: "https://untrusted.example" },
  });
  expect(untrusted.status()).toBe(200);
  expect(untrusted.headers()["access-control-allow-origin"]).toBe(origin);
  expect(untrusted.headers()["access-control-allow-origin"]).not.toBe("https://untrusted.example");
});
