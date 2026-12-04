import { useEffect, useRef } from "react";
import { accuracyLabel, type LocationFix } from "./use-student-location";

// The SDK's circle takes a radius in metres and scales it at the current zoom.
export function KakaoLocation({
  map,
  fix,
}: {
  map: kakao.maps.Map;
  fix: LocationFix;
}) {
  const native = useRef<{
    dot: kakao.maps.CustomOverlay;
    range: kakao.maps.Circle;
    label: HTMLElement;
  } | null>(null);
  useEffect(() => {
    const label = document.createElement("span");
    label.className = "location-dot";
    label.setAttribute("role", "img");
    const color = getComputedStyle(document.documentElement)
      .getPropertyValue("--color-accent")
      .trim();
    const position = map.getCenter();
    const dot = new kakao.maps.CustomOverlay({
      content: label,
      position,
      xAnchor: 0.5,
      yAnchor: 0.5,
      zIndex: 1,
      clickable: false,
    });
    const range = new kakao.maps.Circle({
      center: position,
      radius: 0,
      strokeColor: color,
      strokeOpacity: 0.38,
      strokeWeight: 1,
      fillColor: color,
      fillOpacity: 0.13,
    });
    native.current = { dot, range, label };
    return () => {
      dot.setMap(null);
      range.setMap(null);
      native.current = null;
    };
  }, [map]);
  useEffect(() => {
    const layers = native.current;
    if (!layers) return;
    const position = new kakao.maps.LatLng(fix.lat, fix.lng);
    layers.dot.setPosition(position);
    layers.range.setPosition(position);
    layers.range.setRadius(fix.accuracy);
    layers.label.setAttribute("aria-label", accuracyLabel(fix));
    layers.range.setMap(map);
    layers.dot.setMap(map);
  }, [map, fix]);
  return null;
}
