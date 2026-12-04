import { test, expect, type Page } from "@playwright/test";

const base = process.env.KAKAO_SMOKE_URL;
const first = { latitude: 37.451108, longitude: 126.653045, accuracy: 22 };
const second = { latitude: 37.448229, longitude: 126.655693, accuracy: 85 };
const outside = { latitude: 37.4609, longitude: 126.6814, accuracy: 120 };
const locate = (p: Page) => p.getByRole("button", { name: "현재 위치로 이동" });
const dot = (p: Page) => p.locator(".location-dot");
const map = (p: Page) => p.locator(base ? ".kakao" : ".schematic");
const pin = (p: Page) => map(p).locator(".pin:not([inert])").first();
async function open(p: Page) {
  await p.goto(base || "/");
  await expect(pin(p)).toBeVisible();
}
async function cameraSample(p: Page) {
  if (!base) return p.locator(".basemap").getAttribute("viewBox");
  return map(p)
    .locator(".pin:not([inert])")
    .evaluateAll((nodes) =>
      nodes
        .map((el) => {
          const b = el.parentElement!.getBoundingClientRect();
          return [
            el.getAttribute("data-marker-id"),
            Math.round(b.x),
            Math.round(b.y),
          ];
        })
        .sort()
        .join("/"),
    );
}
test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });

test("현위치 요청과 GPS 갱신은 카메라, 검색, 시트 및 건의 위치와 분리된다", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation(first);
  await open(page);
  await expect(dot(page)).toHaveCount(0);
  const initial = await cameraSample(page);
  await locate(page).click();
  await expect(dot(page)).toHaveAccessibleName(/22m/);
  await expect.poll(() => cameraSample(page)).not.toBe(initial);
  const centered = await cameraSample(page);
  await context.setGeolocation(second);
  await expect(dot(page)).toHaveAccessibleName(/85m/);
  expect(await cameraSample(page)).toBe(centered);
  if (!base)
    expect(
      Number(await page.locator(".location-range").getAttribute("rx")),
    ).toBeGreaterThan(85);
  await locate(page).click();
  await expect.poll(() => cameraSample(page)).not.toBe(centered);
  await page.getByRole("button", { name: "지도 범위 맞추기" }).click();
  await page.locator(".sheet-handle").click();
  await expect(dot(page)).toHaveAccessibleName(/85m/);
  await page.getByRole("button", { name: "시트 닫기" }).click();
  await page.getByRole("searchbox").fill("5호관");
  await page
    .locator(".quick-filters")
    .getByRole("button", { name: "남은 음료" })
    .click();
  await expect(dot(page)).toHaveAccessibleName(/85m/);
  await page.getByRole("button", { name: "시트 닫기" }).click();
  await page.getByRole("button", { name: "추가 설치 건의" }).click();
  await expect(page.getByRole("button", { name: "다음" })).toBeDisabled();
  await locate(page).click();
  await expect(page.getByRole("button", { name: "다음" })).toBeDisabled();
  await expect(map(page).locator(".pin.kind-candidate")).toHaveCount(0);
  await info.attach("location-in-wizard", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
});

test("캠퍼스 밖 측정값과 지도 복귀", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation(outside);
  await open(page);
  const home = await cameraSample(page);
  await locate(page).click();
  await expect(
    page.getByText(/측정 위치가 캠퍼스 관리 구역 밖/).first(),
  ).toBeVisible();
  if (base) {
    await expect(dot(page)).toHaveAccessibleName(/120m/);
    await expect.poll(() => cameraSample(page)).not.toBe(home);
  } else {
    await expect(dot(page)).toHaveCount(0);
    expect(await cameraSample(page)).toBe(home);
  }
  await page.getByRole("button", { name: "지도 범위 맞추기" }).click();
  await expect.poll(() => cameraSample(page)).toBe(home);
});

test("브라우저의 위치 권한 거부는 지도나 마커를 변경하지 않는다", async ({
  page,
  context,
}) => {
  await context.grantPermissions([]);
  await open(page);
  const before = await cameraSample(page);
  expect(
    await page.evaluate(
      async () =>
        (await navigator.permissions.query({ name: "geolocation" })).state,
    ),
  ).toBe("denied");
  await locate(page).click();
  await expect(locate(page)).toHaveAttribute("data-status", "error");
  await expect(dot(page)).toHaveCount(0);
  expect(await cameraSample(page)).toBe(before);
});

test("권한 거부, 위치 확인 실패, 시간 초과 및 미지원에서 재시도할 수 있다", async ({
  page,
}) => {
  for (const [code, message] of [
    [1, "위치 접근이 차단"],
    [2, "기기의 위치 설정"],
    [3, "위치 확인 시간이 초과"],
    [0, "이 브라우저에서는"],
  ] as const) {
    await page.addInitScript(
      (code) =>
        Object.defineProperty(navigator, "geolocation", {
          configurable: true,
          value: code
            ? {
                getCurrentPosition: (
                  _ok: unknown,
                  fail: (e: { code: number }) => void,
                ) => setTimeout(() => fail({ code }), 120),
              }
            : undefined,
        }),
      code,
    );
    await open(page);
    await locate(page).click();
    await expect(page.getByText(new RegExp(message)).first()).toBeVisible();
    await expect(locate(page)).toHaveAttribute("data-status", "error");
    await expect(dot(page)).toHaveCount(0);
    await expect(locate(page)).toBeEnabled();
  }
});

test("사용자 지도 조작은 대기 중인 카메라 이동을 취소하고 탭을 떠나면 추적을 해제한다", async ({
  page,
}) => {
  await page.addInitScript((coords) => {
    type Success = (p: { coords: typeof coords; timestamp: number }) => void;
    const probe = { gets: 0, clears: 0, watches: 0, receive: () => {} };
    Object.assign(window, { geoProbe: probe });
    const receive = (fn: Success) => {
      probe.receive = () => fn({ coords, timestamp: Date.now() });
    };
    Object.defineProperty(navigator, "geolocation", {
      value: {
        getCurrentPosition(fn: Success) {
          probe.gets++;
          receive(fn);
        },
        watchPosition(fn: Success) {
          probe.watches++;
          receive(fn);
          return 7;
        },
        clearWatch() {
          probe.clears++;
        },
      },
    });
  }, first);
  const probe = () =>
    page.evaluate(
      () =>
        Reflect.get(window, "geoProbe") as {
          gets: number;
          clears: number;
          watches: number;
        },
    );
  const publish = () =>
    page.evaluate(() => Reflect.get(window, "geoProbe").receive());
  await open(page);
  expect((await probe()).gets).toBe(0);
  await locate(page).click();
  await expect(locate(page)).toHaveAttribute("aria-busy", "true");
  const rect = await map(page).boundingBox();
  await page.mouse.move(rect!.x + 60, rect!.y + 180);
  await page.mouse.down();
  await page.mouse.move(rect!.x + 100, rect!.y + 220, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const dragged = await cameraSample(page);
  await publish();
  await expect(dot(page)).toBeVisible();
  expect(await cameraSample(page)).toBe(dragged);
  await locate(page).click();
  expect((await probe()).gets).toBe(1);
  await page.locator('.student-tabs a[href="/guide"]').click();
  await expect.poll(async () => (await probe()).clears).toBe(1);
  await publish();
  await expect(dot(page)).toHaveCount(0);
  await page.locator('.student-tabs a[href="/"]').click();
  await expect(locate(page)).toHaveAttribute("data-status", "idle");
  expect((await probe()).watches).toBe(1);
});

test("작은 화면과 데스크톱에서 현위치 컨트롤 사용", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation(first);
  for (const [width, height] of [
    [320, 568],
    [454, 312],
    [390, 844],
    [1366, 768],
  ]) {
    await page.setViewportSize({ width, height });
    await open(page);
    const b = await locate(page).boundingBox();
    expect(b).toBeTruthy();
    if (width < 600) {
      expect(b!.width).toBeGreaterThanOrEqual(44);
      expect(b!.height).toBeGreaterThanOrEqual(44);
    }
    await locate(page).click();
    await expect(dot(page)).toHaveAccessibleName(/22m/);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await info.attach("location-" + width, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  }
});
