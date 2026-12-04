"""Playwright-based meeting room booking automation."""

from __future__ import annotations

import logging
import re
import shutil
import sys
import time
from pathlib import Path

from playwright.sync_api import Page, TimeoutError as PlaywrightTimeoutError, sync_playwright

from booking.capacity_utils import CAPACITY_TIERS, CAPACITY_UI_OPTIONS
from booking.config import BookingConfig
from booking.room_utils import room_preference_key

MEETING_ROOM_URL = "https://inner.welink.huawei.com/meetingroom/#/"

BUILDING_PREFIXES = [
    "练秋湖",
    "上研基地",
    "东方万国",
    "中宝盛达",
    "国家会展中心",
    "基地三区",
    "基地二区",
    "海阳工厂",
    "由度金闽园",
    "绿洲智谷",
    "通朋实业",
    "金桥出口区",
]

INSTITUTE_SELECTOR = (
    "div.sc-iwaiBT.cQOeTL:nth-of-type(2) div.ev_selectCom:nth-of-type(1) "
    "span.ev_input.ev_select"
)
REGION_SELECTOR = (
    "div.sc-iwaiBT.cQOeTL:nth-of-type(2) div.ev_selectCom:nth-of-type(2) "
    "span.ev_input.ev_select"
)
BUILDING_SELECTOR = (
    "div.sc-iwaiBT.cQOeTL:nth-of-type(2) div.ev_selectCom:nth-of-type(3) "
    "span.ev_input.ev_select"
)
FLOOR_SELECTOR = (
    "div.sc-iwaiBT.cQOeTL:nth-of-type(2) div.ev_selectCom:nth-of-type(4) "
    "span.ev_input.ev_select"
)
FLOOR_SELECTOR_ALT = "div.ev_selectCom:nth-of-type(4) span.ev_input.ev_select"
POPUP_OPTION = 'div.ev_popup_container span[role="option"]'
THEME_INPUT_LOCATORS = [
    "#ev_tf_10000_input",
    "[placeholder*='主题']",
    "input[placeholder*='主题']",
    "#meeting_subject",
    "[id*='subject']",
]


class BookingError(Exception):
    """Raised when a booking step fails."""


def find_browser() -> str:
    """Locate Chrome or Edge. A fresh Playwright browser has no WeLink login."""
    if sys.platform == "win32":
        candidates = [
            Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
            Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
            Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
            Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
        ]
    elif sys.platform == "darwin":
        candidates = [
            Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
            Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
        ]
    else:
        for name in ("google-chrome", "chromium", "microsoft-edge"):
            found = shutil.which(name)
            if found:
                return found
        candidates = []
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    raise BookingError("找不到 Chrome 或 Edge。安装后再订物理会议室。")


class MeetingRoomBooker:
    """Automates WeLink meeting room reservation."""

    def __init__(
        self,
        config: BookingConfig,
        logger: logging.Logger | None = None,
    ) -> None:
        self.config = config
        self.logger = logger or logging.getLogger("meeting_helper")
        self.page: Page | None = None
        self._browser = None
        self._target_room: str | None = None
        self._target_data_rid: str | None = None
        self._target_page_num: int = 1
        self._current_page: int = 1
        self._time_container = None
        self._all_candidates: list[tuple[int, str, str, int]] = []

    def run(self) -> bool:
        """Execute the full booking flow."""
        cfg = self.config
        self.logger.info(
            "Booking: institute=%s region=%s building=%s floor=%s "
            "capacity_tiers=%s time=%s-%s date=%s",
            cfg.institute,
            cfg.region,
            cfg.building,
            cfg.floor,
            cfg.capacity_tiers,
            cfg.start_time,
            cfg.end_time,
            cfg.target_date,
        )
        self.logger.debug("Time slot indices: %s", cfg.time_indices)

        try:
            with sync_playwright() as playwright:
                profile = Path.home() / ".workbench" / "welink-meeting" / "room-browser"
                profile.mkdir(parents=True, exist_ok=True)
                self._browser = playwright.chromium.launch_persistent_context(
                    str(profile),
                    executable_path=find_browser(),
                    headless=False,
                    args=["--start-maximized"],
                    viewport={"width": 1920, "height": 1080},
                )
                self.page = self._browser.pages[0] if self._browser.pages else self._browser.new_page()
                try:
                    self.navigate_to_meeting_room()
                    self.fill_theme()
                    self.click_add_room()
                    self._collect_candidates_across_tiers()
                    self.find_available_room()
                    self.select_room()
                    self.select_time_slots()
                    self.confirm_and_book()
                    self.verify_and_hold()
                    return True
                finally:
                    self._browser.close()
        except BookingError as exc:
            self.logger.error("%s", exc)
            return False
        except Exception:
            self.logger.exception("Unexpected error during booking")
            return False

    def _collect_candidates_across_tiers(self) -> None:
        """Loop over capacity tiers, query each, and merge candidates.

        Q7 strategy B: traverse every tier, collect candidates per tier,
        merge into a global pool, then let find_available_room pick the
        best room across the union. Q8 choice B: in-code reset (no page
        refresh between tiers). Q9: single value also walks this loop
        (set size = 1). Q10: `any` is a sentinel — skip select_capacity
        and query the unfiltered full set.
        """
        tiers = self.config.capacity_tiers or ["any"]
        self.logger.info(
            "Collecting candidates across %d tier(s): %s",
            len(tiers),
            tiers,
        )
        # Global candidate pool: appended per tier, deduped at the end.
        self._all_candidates = []
        # Track seen rids across tiers so we don't re-process rooms already
        # captured by a previous tier (Q7 union dedup).
        seen_rids: set[str] = set()
        for tier in tiers:
            self.logger.info("=== Tier: %s ===", tier)
            if tier == "any":
                self.logger.debug(
                    "Capacity filter skipped (any sentinel, Q4+Q10)"
                )
            else:
                self.select_capacity(tier)
            self.select_location()
            self.select_date()
            self._click_query_button(f"after tier {tier} setup")
            self.collect_candidates(_append_to=self._all_candidates,
                                    _seen_rids=seen_rids)
        if not self._all_candidates:
            raise BookingError("No candidate meeting rooms found across tiers")

    @property
    def _p(self) -> Page:
        if self.page is None:
            raise BookingError("Browser page not initialized")
        return self.page

    def _wait(self, seconds: float) -> None:
        time.sleep(seconds)

    def navigate_to_meeting_room(self) -> None:
        self.logger.info("Navigating to meeting room page")
        try:
            self._p.goto(
                MEETING_ROOM_URL,
                wait_until="domcontentloaded",
                timeout=60000,
            )
        except Exception as exc:
            raise BookingError(f"Failed to open meeting room: {exc}") from exc

        deadline = time.time() + 180
        while "login" in self._p.url or "sso" in self._p.url:
            if time.time() > deadline:
                raise BookingError("登录没有完成。请重新运行同一条命令，在打开的窗口里登录。")
            self.logger.info("请在打开的浏览器窗口完成登录")
            self._wait(3)
        self.logger.info("Meeting room page loaded")

    def _wait_for_theme_input(self, *, click: bool = False) -> str | None:
        """Wait for a theme input to appear; optionally click without filling."""
        for i, locator_str in enumerate(THEME_INPUT_LOCATORS, 1):
            try:
                self.logger.debug(
                    "Theme locator attempt %d/%d: %s",
                    i,
                    len(THEME_INPUT_LOCATORS),
                    locator_str,
                )
                theme_input = self._p.locator(locator_str)
                theme_input.first.wait_for(state="visible", timeout=10000)
                if click:
                    theme_input.first.click(force=True)
                return locator_str
            except Exception as exc:
                self.logger.debug(
                    "Theme locator %s failed: %s", locator_str, type(exc).__name__
                )
        return None

    def fill_theme(self) -> None:
        if not self.config.theme:
            self.logger.info("Skipping meeting theme (empty)")
            locator = self._wait_for_theme_input(click=True)
            if locator:
                self.logger.debug(
                    "Theme input focused without filling: %s", locator
                )
            return

        self.logger.info("Filling meeting theme")
        locator = self._wait_for_theme_input()
        if locator:
            self._p.locator(locator).first.fill(self.config.theme)
            self.logger.info("Theme filled using locator %s", locator)
            return

        all_inputs = self._p.locator("input")
        if all_inputs.count() > 0:
            all_inputs.first.fill(self.config.theme)
            self.logger.info("Theme filled using first input element")
            return

        raise BookingError("Failed to fill meeting theme")

    def click_add_room(self) -> None:
        self.logger.info("Clicking add meeting room button")
        add_room_btn = self._p.locator("text=添加会议室")
        try:
            add_room_btn.first.wait_for(state="visible", timeout=15000)
        except Exception as exc:
            raise BookingError("Add meeting room button not found") from exc
        add_room_btn.first.click(force=True)
        self.logger.info("Add meeting room button clicked")
        self._wait(3)

    def select_capacity(self, tier: str | None = None) -> None:
        """Select the capacity dropdown value for the given tier.

        If ``tier`` is ``None`` or ``"any"``, the capacity filter is skipped
        (Q4 fast path: `any` = full set, no UI trigger click needed).
        Otherwise the WeLink capacity dropdown is set to the single tier's
        label. The WeLink UI is single-select (Q1), so this is invoked once
        per tier in the outer loop — never as a multi-select.
        """
        if tier is None or tier == "any":
            self.logger.debug(
                "Capacity filter skipped (tier=%r, any sentinel)",
                tier,
            )
            return

        label = CAPACITY_TIERS[tier]
        self.logger.info("Selecting capacity tier: %s (%s)", tier, label)

        trigger = None
        foldings = self._p.locator("span.ev_dropDown_folding")
        for i in range(foldings.count()):
            text = foldings.nth(i).inner_text().strip()
            if text in CAPACITY_UI_OPTIONS:
                trigger = foldings.nth(i)
                break

        if trigger is None:
            raise BookingError("Capacity dropdown trigger not found")

        trigger.click(force=True)
        self._wait(2)

        popup = self._p.locator(
            ".ev_dropDown_list.advance-search-dropDown, "
            ".ev_popup.advance-search-dropDown"
        )
        try:
            popup.first.wait_for(state="visible", timeout=5000)
        except Exception as exc:
            raise BookingError("Capacity dropdown popup not found") from exc

        option = popup.first.get_by_text(label, exact=True)
        if option.count() == 0:
            raise BookingError(f"Capacity option not found: {label!r}")
        option.first.click(force=True)
        self._wait(2)

        current = trigger.inner_text().strip()
        if current != label:
            raise BookingError(
                f"Capacity dropdown did not update: expected {label!r}, got {current!r}"
            )
        self.logger.info("Capacity selected: %s", label)

    def _click_popup_option(
        self,
        label: str,
        match_fn,
        *,
        required: bool = True,
    ) -> bool:
        all_opts = self._p.locator(POPUP_OPTION)
        count = all_opts.count()
        self.logger.debug("%s: found %d options", label, count)
        for i in range(count):
            opt_text = all_opts.nth(i).inner_text()
            opt_aria = all_opts.nth(i).get_attribute("aria-label") or ""
            self.logger.debug(
                "option[%d] text=%r aria-label=%r", i, opt_text, opt_aria
            )
            if match_fn(opt_text, opt_aria):
                all_opts.nth(i).click(force=True)
                self.logger.info("%s selected: %s", label, opt_text)
                return True
        if required:
            raise BookingError(f"{label} option not found")
        return False

    def _click_query_button(self, context_label: str) -> None:
        query_btn = self._p.locator("#ev_bt_1007")
        if query_btn.count() == 0:
            query_btn = self._p.locator('button:has-text("查询")')
        if query_btn.count() == 0:
            raise BookingError(f"Query button not found ({context_label})")
        query_btn.first.click(force=True)
        self._wait(5)
        self.logger.info("Query button clicked (%s)", context_label)

    def _select_floor_from_dropdown(self, context_label: str) -> None:
        floor_div = self._p.locator(FLOOR_SELECTOR)
        if floor_div.count() == 0:
            floor_div = self._p.locator(FLOOR_SELECTOR_ALT)
        if floor_div.count() == 0:
            self._wait(3)
            floor_div = self._p.locator(FLOOR_SELECTOR)

        if floor_div.count() == 0:
            raise BookingError(f"Floor dropdown not found ({context_label})")

        floor_div.first.click(force=True)
        self._wait(2)
        self._p.mouse.wheel(0, 800)
        self._wait(2)

        floor = self.config.floor
        all_floor_opts = self._p.locator("span.ev_popup_option")
        self.logger.debug("Found %d floor options", all_floor_opts.count())
        for i in range(all_floor_opts.count()):
            opt_text = all_floor_opts.nth(i).inner_text()
            self.logger.debug("floor option[%d]: %s", i, opt_text)
            if f"{floor}楼" in opt_text or f"Floor {floor}" in opt_text:
                all_floor_opts.nth(i).click(force=True)
                self._wait(2)
                self.logger.info("Floor selected: %s (%s)", floor, context_label)
                return
        raise BookingError(f"Floor {floor} not found in dropdown ({context_label})")

    def select_location(self) -> None:
        cfg = self.config
        self.logger.info(
            "Selecting location: institute=%s region=%s building=%s floor=%s",
            cfg.institute,
            cfg.region,
            cfg.building,
            cfg.floor,
        )
        self._wait(5)

        institute_div = self._p.locator(INSTITUTE_SELECTOR)
        if institute_div.count() == 0:
            raise BookingError("Institute dropdown not found")
        institute_div.first.click(force=True)
        self._wait(2)

        def institute_match(text: str, aria: str) -> bool:
            if cfg.institute == "东莞":
                return "东莞(DongGuan)" in text or "东莞(DongGuan)" in aria
            if cfg.institute == "深圳":
                return "深圳(Shenzhen)" in text or "深圳(Shenzhen)" in aria
            return "China Region(研究所)" in text or "研究所" in aria

        self._click_popup_option("Institute", institute_match)
        self._wait(3)

        self.logger.debug("Waiting for region dropdown to update")
        self._wait(5)

        try:
            institute_value = self._p.locator(
                "div.sc-iwaiBT.cQOeTL:nth-of-type(2) "
                "div.ev_selectCom:nth-of-type(1) span"
            ).first.inner_text()
            self.logger.debug("Current institute display: %s", institute_value)
        except Exception:
            self.logger.debug("Could not read current institute display")

        region_div = self._p.locator(REGION_SELECTOR)
        if region_div.count() == 0:
            raise BookingError("Region dropdown not found")
        region_div.first.click(force=True)
        self._wait(2)

        region = cfg.region

        def region_match(text: str, aria: str) -> bool:
            return region in text or region in aria or text == region

        self._click_popup_option("Region", region_match)

        building_div = self._p.locator(BUILDING_SELECTOR)
        if building_div.count() == 0:
            raise BookingError("Building dropdown not found")
        building_div.first.click(force=True)
        self._wait(2)

        building = cfg.building
        building_normalized = building.replace(" ", "")
        is_shenzhen_g = "深圳" in cfg.institute or (
            "G" in building and "-" in building
        )

        if not self._select_building_option(
            building, building_normalized, is_shenzhen_g
        ):
            raise BookingError(f"Building not found: {building!r}")

        is_shenzhen_g_with_floor = "深圳" in cfg.institute and (
            "-" in building and "F" in building
        )
        is_beijing_huanbaoyuan = "北京" in cfg.institute and (
            "环保园" in cfg.region or "环保园" in building
        )
        is_shanghai_lianqiuhu = "上海" in cfg.institute and (
            "练秋湖" in cfg.region or "练秋湖" in building
        )

        if is_shenzhen_g_with_floor:
            self.logger.info(
                "Shenzhen G-zone: building %s includes floor, skipping floor select",
                building,
            )
            self._wait(2)
            self._click_query_button("Shenzhen G-zone")
        elif is_beijing_huanbaoyuan or is_shanghai_lianqiuhu:
            location_name = (
                "Beijing Huanbaoyuan" if is_beijing_huanbaoyuan else "Shanghai Lianqiuhu"
            )
            self._wait(2)
            self._click_query_button(location_name)
            self._wait(3)
            self._select_floor_from_dropdown(location_name)
        else:
            self._wait(3)
            self._select_floor_default(is_shenzhen_g_only=(
                "深圳" in cfg.institute and ("G" in cfg.region or "G" in building)
            ))

    def _select_building_option(
        self,
        building: str,
        building_normalized: str,
        is_shenzhen_g: bool,
    ) -> bool:
        all_opts = self._p.locator(POPUP_OPTION)
        self.logger.debug("Building options: %d", all_opts.count())

        for i in range(all_opts.count()):
            opt_text = all_opts.nth(i).inner_text()
            opt_aria = all_opts.nth(i).get_attribute("aria-label") or ""
            opt_text_n = opt_text.replace(" ", "")
            opt_aria_n = opt_aria.replace(" ", "")

            if is_shenzhen_g:
                text_match = opt_text_n == building_normalized
                aria_match = opt_aria_n == building_normalized
            else:
                text_match = (
                    opt_text_n == building_normalized
                    or opt_text_n == building_normalized + "栋"
                )
                aria_match = (
                    opt_aria_n == building_normalized
                    or opt_aria_n == building_normalized + "栋"
                )

            self.logger.debug(
                "building[%d] text_match=%s aria_match=%s",
                i,
                text_match,
                aria_match,
            )
            if text_match or aria_match:
                all_opts.nth(i).click(force=True)
                self._wait(2)
                self.logger.info("Building selected: %s", building)
                return True

        building_number = building.replace("栋", "").replace(" ", "").strip()
        best_match_idx = -1

        if is_shenzhen_g:
            for i in range(all_opts.count()):
                opt_text = all_opts.nth(i).inner_text()
                opt_aria = all_opts.nth(i).get_attribute("aria-label") or ""
                if (
                    building_normalized in opt_text
                    or building_normalized in opt_aria
                ):
                    best_match_idx = i
                    break
        else:
            for i in range(all_opts.count()):
                opt_text = all_opts.nth(i).inner_text()
                opt_aria = all_opts.nth(i).get_attribute("aria-label") or ""
                for prefix in BUILDING_PREFIXES:
                    if prefix in opt_text or prefix in opt_aria:
                        pattern = rf"{re.escape(building_number)}([- ]*)栋(?!\d)"
                        if re.search(pattern, opt_text) or re.search(
                            pattern, opt_aria
                        ):
                            best_match_idx = i
                            break
                if best_match_idx >= 0:
                    break

        if best_match_idx >= 0:
            all_opts.nth(best_match_idx).click(force=True)
            self._wait(2)
            self.logger.info("Building selected via fuzzy match: %s", building)
            return True
        return False

    def _select_floor_default(self, *, is_shenzhen_g_only: bool) -> None:
        floor_div = self._p.locator(FLOOR_SELECTOR)
        if floor_div.count() == 0:
            floor_div = self._p.locator(FLOOR_SELECTOR_ALT)
        if floor_div.count() == 0:
            self._wait(3)
            floor_div = self._p.locator(FLOOR_SELECTOR)

        if floor_div.count() == 0 and is_shenzhen_g_only:
            self.logger.debug("Floor dropdown missing, trying query button")
            query_btn = self._p.locator("#ev_bt_1007")
            if query_btn.count() == 0:
                query_btn = self._p.locator('button:has-text("查询")')
            if query_btn.count() == 0:
                all_buttons = self._p.locator("button")
                for i in range(all_buttons.count()):
                    if "查询" in all_buttons.nth(i).inner_text():
                        query_btn = all_buttons.nth(i)
                        break
            if query_btn.count() > 0:
                query_btn.first.click(force=True)
                self._wait(5)
                floor_div = self._p.locator(FLOOR_SELECTOR)
            else:
                raise BookingError("Query button not found for Shenzhen G-zone floor")

        if floor_div.count() == 0:
            self._wait(3)
            floor_div = self._p.locator(FLOOR_SELECTOR)

        if floor_div.count() == 0:
            self.logger.warning(
                "Floor dropdown not found, continuing without floor selection"
            )
            return

        self._select_floor_from_dropdown("default")

    def select_date(self) -> None:
        target_date = self.config.target_date
        self.logger.info("Selecting date: %s", target_date)
        date_container = self._p.locator("div.sc-bBjSGg.eAesdS")
        if date_container.count() == 0:
            raise BookingError("Date container not found")

        all_date_divs = date_container.locator("div")
        self.logger.debug("Found %d date elements", all_date_divs.count())

        for i in range(all_date_divs.count()):
            date_div = all_date_divs.nth(i)
            data_value = date_div.get_attribute("data-value") or ""
            date_text = date_div.inner_text()[:50]
            self.logger.debug(
                "date[%d] text=%r data-value=%r", i, date_text, data_value
            )

        for i in range(all_date_divs.count()):
            date_div = all_date_divs.nth(i)
            data_value = date_div.get_attribute("data-value") or ""
            if target_date in data_value:
                date_div.click(force=True)
                self._wait(2)
                self.logger.info("Date selected: %s", target_date)
                return

        raise BookingError(f"Target date not found: {target_date}")

    def _get_page_count(self) -> int:
        all_paging = self._p.locator('span.ev_paging_page[tabindex="0"]')
        count = all_paging.count()
        return count if count > 0 else 1

    def _navigate_to_page(self, page_num: int) -> None:
        if page_num == self._current_page:
            return
        all_paging = self._p.locator('span.ev_paging_page[tabindex="0"]')
        if all_paging.count() < page_num:
            raise BookingError(f"Page {page_num} not found (max={all_paging.count()})")
        if page_num > 1:
            self.logger.debug("Navigating to page %d", page_num)
        all_paging.nth(page_num - 1).click(force=True)
        self._wait(3)
        self._current_page = page_num

    def _parse_building_match_keys(
        self, *, for_pagination: bool = False, for_collect: bool = False
    ) -> tuple[str, bool]:
        """Return (building_number, floor_embedded_in_building)."""
        cfg = self.config
        building = cfg.building
        floor = cfg.floor

        if "北京" in cfg.institute and "环保园" in building:
            match = re.search(r"([A-Za-z]+[\d]+)", building)
            return (match.group(1) if match else building, False)

        is_shenzhen_g = "深圳" in cfg.institute or (
            "G" in building and ("-" in building or for_pagination)
        )
        if is_shenzhen_g:
            if for_collect:
                return building.split("-")[0], False
            if "-" in building:
                return building.replace("F", ""), True
            return f"{building}-{floor}", True

        building_number = building
        if "栋" in building:
            parts = building.split()
            if len(parts) >= 2:
                building_number = parts[-1].replace("栋", "")
            else:
                match = re.search(r"([A-Za-z]+[\d]*)", building)
                if match:
                    building_number = match.group(1)

        return building_number, False

    def _room_matches_candidate_floor(
        self, room_text: str, floor: int, building_number: str
    ) -> bool:
        building_match = building_number in room_text
        floor_match = f"-{floor}-" in room_text or f"{floor}F" in room_text
        return building_match and floor_match

    def collect_candidates(
        self,
        _append_to: list[tuple[int, str, str, int]] | None = None,
        _seen_rids: set[str] | None = None,
    ) -> None:
        """Collect candidate meeting rooms across all pages.

        When ``_append_to`` is ``None`` (default): the tier's collected
        candidates replace ``self._all_candidates`` (legacy single-tier
        behavior).

        When ``_append_to`` is a list (passed by
        ``_collect_candidates_across_tiers``): the tier's candidates are
        appended to it, skipping rids already in ``_seen_rids``; this
        makes the outer loop a union across tiers (Q7 strategy B).
        """
        self.logger.info("Collecting candidate meeting rooms across all pages")
        cfg = self.config
        self._current_page = 0
        max_pages = self._get_page_count()
        self.logger.debug("Found %d paging buttons", max_pages)

        target_floor = cfg.floor_int
        floor_priority = sorted(
            range(1, 7), key=lambda f: (abs(f - target_floor), f)
        )
        self.logger.debug("Floor priority: %s", floor_priority)

        building_number, _ = self._parse_building_match_keys(
            for_pagination=False, for_collect=True
        )
        raw_by_page: dict[int, list[tuple[int, str, str]]] = {}

        for page_num in range(1, max_pages + 1):
            self._navigate_to_page(page_num)
            room_container = self._p.locator("div.sc-jNnpTB.fHaOVV")
            if room_container.count() == 0:
                raise BookingError("Meeting room container not found")

            room_spans = room_container.locator("span[data-rid]")
            page_rooms: list[tuple[int, str, str]] = []
            matched_on_page = 0

            for i in range(room_spans.count()):
                room_text = room_spans.nth(i).inner_text()
                for f in floor_priority:
                    if self._room_matches_candidate_floor(
                        room_text, f, building_number
                    ):
                        data_rid = room_spans.nth(i).get_attribute("data-rid")
                        room_name = room_text.strip()
                        page_rooms.append((f, room_name, data_rid or ""))
                        matched_on_page += 1
                        break
                else:
                    floor_match = any(
                        f"-{f}-" in room_text or f"{f}F" in room_text
                        for f in floor_priority
                    )
                    if floor_match:
                        self.logger.debug(
                            "Skip %s: floor match but building mismatch",
                            room_text[:30],
                        )

            raw_by_page[page_num] = page_rooms
            self.logger.debug(
                "Page %d/%d: %d rooms, %d matched %s",
                page_num,
                max_pages,
                room_spans.count(),
                matched_on_page,
                building_number,
            )

        candidates: list[tuple[int, str, str, int]] = []
        seen_rids: set[str] = set()
        for f in floor_priority:
            tier_rooms: list[tuple[int, str, str, int]] = []
            for page_num in range(1, max_pages + 1):
                for floor_val, room_name, data_rid in raw_by_page.get(page_num, []):
                    if floor_val != f or data_rid in seen_rids:
                        continue
                    # In multi-tier union mode, skip rids already collected
                    # by a previous tier (Q7 union dedup).
                    if _seen_rids is not None and data_rid in _seen_rids:
                        continue
                    seen_rids.add(data_rid)
                    if _seen_rids is not None:
                        _seen_rids.add(data_rid)
                    tier_rooms.append((f, room_name, data_rid, page_num))

            if cfg.room:
                tier_rooms.sort(key=lambda item: room_preference_key(item[1], cfg.room))
                self.logger.debug(
                    "Room priority for floor %d: %s",
                    f,
                    [item[1] for item in tier_rooms],
                )

            for f_val, room_name, data_rid, page_num in tier_rooms:
                candidates.append((f_val, room_name, data_rid, page_num))
                self.logger.debug(
                    "Candidate: %s (floor %d, page %d, rid=%s)",
                    room_name,
                    f_val,
                    page_num,
                    data_rid,
                )

        if not candidates and _append_to is None:
            raise BookingError("No candidate meeting rooms found")

        if _append_to is not None:
            _append_to.extend(candidates)
            self.logger.info(
                "Appended %d candidate rooms from %d pages (total=%d)",
                len(candidates),
                max_pages,
                len(_append_to),
            )
        else:
            self._all_candidates = candidates
            self.logger.info(
                "Collected %d candidate rooms from %d pages",
                len(candidates),
                max_pages,
            )

    def find_available_room(self) -> None:
        cfg = self.config
        self.logger.info(
            "Checking availability for %s-%s (indices=%s)",
            cfg.start_time,
            cfg.end_time,
            cfg.time_indices,
        )
        time_container = self._p.locator("div.sc-dPaOmx.eHqJSq")
        self._time_container = time_container

        for _floor, room_name, data_rid, page_num in self._all_candidates:
            self._navigate_to_page(page_num)
            self.logger.debug(
                "Checking room %s (rid=%s, page=%d)", room_name, data_rid, page_num
            )
            time_available = True
            for time_idx in cfg.time_indices:
                time_slot = time_container.locator(
                    f'div[data-rid="{data_rid}"][data-index="{time_idx}"]'
                )
                if time_slot.count() == 0:
                    time_available = False
                    break
                slot_class = time_slot.first.get_attribute("class") or ""
                self.logger.debug(
                    "index=%d class=%r", time_idx, slot_class
                )
                if slot_class in ("order", "over"):
                    time_available = False
                    break

            if time_available:
                self.logger.info(
                    "Room available: %s for %s-%s",
                    room_name,
                    cfg.start_time,
                    cfg.end_time,
                )
                self._target_room = room_name
                self._target_data_rid = data_rid
                self._target_page_num = page_num
                return

        raise BookingError(
            f"No room available for {cfg.start_time}-{cfg.end_time}"
        )

    def select_room(self) -> None:
        if not self._target_data_rid:
            raise BookingError("No target room selected")
        self._navigate_to_page(self._target_page_num)
        self.logger.info("Selecting room: %s", self._target_room)
        room_span = self._p.locator(f'span[data-rid="{self._target_data_rid}"]')
        if room_span.count() == 0:
            raise BookingError(f"Room span not found for rid={self._target_data_rid}")

        room_span.first.scroll_into_view_if_needed()
        self._wait(1)
        room_span.first.click(force=True)
        self._wait(3)

        time_container = self._time_container
        if time_container is None:
            time_container = self._p.locator("div.sc-dPaOmx.eHqJSq")
            self._time_container = time_container

        test_slot = time_container.locator(
            f'div[data-rid="{self._target_data_rid}"]'
            f'[data-index="{self.config.time_indices[0]}"]'
        )
        if test_slot.count() == 0:
            raise BookingError("Time slot area not ready after room selection")
        self.logger.info("Room selected, time slot area ready")

    def select_time_slots(self) -> None:
        cfg = self.config
        rid = self._target_data_rid
        if not rid:
            raise BookingError("No target room for time slot selection")

        time_container = self._time_container
        if time_container is None:
            time_container = self._p.locator("div.sc-dPaOmx.eHqJSq")

        self.logger.info(
            "Selecting time slots %s-%s (%d slots)",
            cfg.start_time,
            cfg.end_time,
            len(cfg.time_indices),
        )

        for i, time_idx in enumerate(cfg.time_indices):
            time_slot = time_container.locator(
                f'div[data-rid="{rid}"][data-index="{time_idx}"]'
            )
            if time_slot.count() == 0:
                raise BookingError(f"Time slot not found: data-index={time_idx}")

            hour = time_idx // 2
            minute = (time_idx % 2) * 30
            success = False
            for attempt in range(1, 21):
                time_slot.first.click(force=True)
                self._wait(1.0)
                current_class = time_slot.first.get_attribute("class") or ""
                if current_class == "selected":
                    self.logger.debug(
                        "Slot %d/%d %02d:%02d selected on attempt %d",
                        i + 1,
                        len(cfg.time_indices),
                        hour,
                        minute,
                        attempt,
                    )
                    success = True
                    break
                self.logger.debug(
                    "Slot %02d:%02d attempt %d class=%r",
                    hour,
                    minute,
                    attempt,
                    current_class,
                )

            if not success:
                raise BookingError(
                    f"Failed to select time slot {hour:02d}:{minute:02d}"
                )

        for time_idx in cfg.time_indices:
            time_slot = time_container.locator(
                f'div[data-rid="{rid}"][data-index="{time_idx}"]'
            )
            final_class = time_slot.first.get_attribute("class") or ""
            hour = time_idx // 2
            minute = (time_idx % 2) * 30
            if final_class != "selected":
                raise BookingError(
                    f"Verification failed for slot {hour:02d}:{minute:02d}: "
                    f"class={final_class!r}"
                )

        self.logger.info("All time slots selected")

    def _try_enable_video_meeting(self) -> None:
        checkbox = self._p.locator("#ev_checkbox_10000")
        if checkbox.count() == 0:
            checkbox = self._p.locator('[aria-label="追加视频会议"]')
        if checkbox.count() == 0:
            raise BookingError("Video meeting checkbox not found")

        checked = checkbox.first.get_attribute("aria-checked") or "false"
        if checked == "true":
            self.logger.info("Video meeting checkbox already checked")
            return

        self.logger.info("Enabling video meeting checkbox")
        checkbox.first.click(force=True)
        self._wait(1)

        checked = checkbox.first.get_attribute("aria-checked") or "false"
        if checked != "true":
            raise BookingError("Failed to enable video meeting")

        self.logger.info("Video meeting enabled")

    def confirm_and_book(self) -> None:
        cfg = self.config
        self.logger.info("Clicking confirm button")
        confirm_btn = self._p.locator("#ev_bt_1005")
        if confirm_btn.count() == 0:
            raise BookingError("Confirm button #ev_bt_1005 not found")
        if confirm_btn.first.is_disabled():
            raise BookingError("Confirm button is disabled")
        confirm_btn.first.click(force=True)
        self._wait(3)
        self.logger.info("Confirm button clicked")

        if cfg.add_video_meeting:
            self._try_enable_video_meeting()

        self.logger.info("Clicking book button")
        book_btn = self._p.locator("#ev_bt_1001")
        if book_btn.count() == 0:
            raise BookingError("Book button #ev_bt_1001 not found")
        self._booking_receipt = self._p.get_by_text(re.compile(r"^(?:预订成功|预定成功|预约成功|预订会议成功|会议室预[订定]成功|Booking successful)[！!。.]?$", re.I))
        if self._booking_receipt.first.is_visible():
            raise BookingError("已有成功提示，无法核实本次预约")
        book_btn.first.click(force=True)
        self.logger.info("Book button clicked")

    def verify_and_hold(self) -> None:
        cfg = self.config
        try:
            self._booking_receipt.first.wait_for(state="visible", timeout=15000)
        except PlaywrightTimeoutError as exc:
            raise BookingError("预约结果未确认，请核对我的预订，勿重复提交") from exc
        self.logger.info(
            "Booking completed: room=%s time=%s-%s theme=%s add_video_meeting=%s",
            self._target_room,
            cfg.start_time,
            cfg.end_time,
            cfg.theme,
            cfg.add_video_meeting,
        )
        if cfg.hold_seconds > 0:
            self.logger.info(
                "Keeping browser open for %d seconds", cfg.hold_seconds
            )
            self._wait(cfg.hold_seconds)
