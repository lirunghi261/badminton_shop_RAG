import { expect, test } from "@playwright/test";

const racketSlug = "vot-cau-long-yonex-astrox-10";

test("chatbot shows sources, compares products, and selects a live SKU", async ({ page }) => {
  await page.goto("/ai-advisor");

  const input = page.getByPlaceholder("Ví dụ: Tôi mới chơi, ngân sách 2 triệu, cần vợt dễ đánh");
  await input.fill("Tìm vợt Yonex dưới 1,5 triệu");
  const chatResponse = page.waitForResponse((response) =>
    response.url().includes("/api/rag/chat") && response.request().method() === "POST" && response.status() === 200,
  );
  await input.press("Enter");
  await chatResponse;

  await expect(page.getByRole("region", { name: /So sánh 2 sản phẩm/ })).toBeVisible();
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
});

test("bag suggestion returns only bag product sources", async ({ page }) => {
  await page.goto("/ai-advisor");

  const bagSuggestion = "Cần túi 2 vợt có ngăn giày, khoảng 1,5 triệu.";
  const chatResponse = page.waitForResponse((response) =>
    response.url().includes("/api/rag/chat") && response.request().method() === "POST" && response.status() === 200,
  );
  await page.getByRole("button", { name: bagSuggestion }).click();
  await chatResponse;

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
    response.url().includes("/api/rag/chat") && response.status() === 200,
  );
  await retryButton.click();
  const { data } = await (await retryResponse).json();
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
