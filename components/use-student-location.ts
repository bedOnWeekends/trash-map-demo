"use client";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { zoneAt, type Point } from "@/lib/model";

export type LocationFix = Point & { accuracy: number };
type Status = "idle" | "loading" | "ready" | "error";

export function accuracyLabel(fix: LocationFix) {
  return "현재 위치 · 정확도 반경 약 " + Math.ceil(fix.accuracy) + "m";
}

const maximumAge = 15000;
const options: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 12000,
  maximumAge,
};

export function useStudentLocation(
  active: boolean,
  center: (fix: LocationFix) => void,
  notify: (text: string, kind?: "info" | "error") => void,
) {
  const [fix, setFix] = useState<LocationFix | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const handlers = useRef({ center, notify });
  useLayoutEffect(() => {
    handlers.current = { center, notify };
  });

  const problemTimer = useRef<number | undefined>(undefined);
  const watch = useRef<number | null>(null);
  const session = useRef(0);
  const acquiring = useRef(false);
  const moveOnFix = useRef(false);
  const latest = useRef<{ point: LocationFix; timestamp: number } | null>(null);

  const stop = useCallback(() => {
    window.clearTimeout(problemTimer.current);
    session.current++;
    acquiring.current = false;
    moveOnFix.current = false;
    latest.current = null;
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
  }, []);
  useLayoutEffect(() => {
    if (!active) return;
    function leave() {
      stop();
      setFix(null);
      setStatus("idle");
    }
    function visibility() {
      if (document.hidden) leave();
    }
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [active, stop]);

  function locate() {
    if (!active || document.hidden || acquiring.current) return;
    const cached = latest.current;
    if (cached && Date.now() - cached.timestamp <= maximumAge) {
      handlers.current.center(cached.point);
      return;
    }
    stop();
    const token = session.current;
    const live = () => token === session.current && !document.hidden;
    function fail(code: number, keepWatching = false) {
      if (!live()) return;
      if (keepWatching) {
        latest.current = null;
        moveOnFix.current = false;
      } else stop();
      setFix(null);
      setStatus("error");
      const message =
        code === 1
          ? "위치 접근이 차단됐어요. 브라우저의 사이트 설정에서 위치를 허용해 주세요."
          : code === 3
            ? "위치 확인 시간이 초과됐어요. 현위치 버튼을 다시 눌러 주세요."
            : code === 0
              ? "이 브라우저에서는 현재 위치를 확인할 수 없어요."
              : "현재 위치를 확인할 수 없어요. 기기의 위치 설정을 확인한 뒤 다시 시도해 주세요.";
      if (keepWatching) {
        // A provider handoff can report POSITION_UNAVAILABLE immediately before a new fix.
        window.clearTimeout(problemTimer.current);
        problemTimer.current = window.setTimeout(() => {
          if (live() && !latest.current)
            handlers.current.notify(message, "error");
        }, 800);
      } else handlers.current.notify(message, "error");
    }
    const geo = navigator.geolocation;
    if (!geo) return fail(0);
    acquiring.current = true;
    moveOnFix.current = true;
    setStatus("loading");
    function receive({ coords, timestamp }: GeolocationPosition) {
      if (!live()) return;
      const { latitude: lat, longitude: lng, accuracy } = coords;
      if (
        !Number.isFinite(lat) ||
        Math.abs(lat) > 90 ||
        !Number.isFinite(lng) ||
        Math.abs(lng) > 180 ||
        !Number.isFinite(accuracy) ||
        accuracy < 0
      )
        return fail(2);
      const point = { lat, lng, accuracy };
      const previous = latest.current;
      if (previous && timestamp < previous.timestamp) return;
      window.clearTimeout(problemTimer.current);
      latest.current = { point, timestamp };
      acquiring.current = false;
      setFix(point);
      setStatus("ready");
      if (moveOnFix.current) {
        moveOnFix.current = false;
        handlers.current.center(point);
      }
      if (!zoneAt(point) && (!previous || zoneAt(previous.point))) {
        handlers.current.notify(
          "측정 위치가 캠퍼스 관리 구역 밖이에요. 캠퍼스로 돌아가려면 ‘지도 범위 맞추기’를 누르세요.",
        );
      }
    }
    const error = (e: GeolocationPositionError) => fail(e.code);
    try {
      geo.getCurrentPosition(
        (position) => {
          receive(position);
          if (live() && typeof geo.watchPosition === "function") {
            try {
              watch.current = geo.watchPosition(
                receive,
                (e) => fail(e.code, e.code !== 1),
                options,
              );
            } catch {
              fail(2);
            }
          }
        },
        error,
        options,
      );
    } catch {
      fail(2);
    }
  }
  return {
    fix,
    status,
    locate,
    cancelMove: () => {
      moveOnFix.current = false;
    },
  };
}
export type StudentLocation = ReturnType<typeof useStudentLocation>;
