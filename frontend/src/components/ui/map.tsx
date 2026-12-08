"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Compass, LocateFixed, Minus, Plus } from "lucide-react";
import { useTheme } from "@/components/providers/ThemeProvider";
import { cn } from "@/lib/utils";

const LIGHT_STYLE =
  "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";
const DARK_STYLE =
  "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

interface MapContextValue {
  map: maplibregl.Map | null;
  isLoaded: boolean;
}

const MapContext = createContext<MapContextValue>({
  map: null,
  isLoaded: false,
});

export function useMap() {
  return useContext(MapContext);
}

export interface MapProps {
  center?: [number, number];
  zoom?: number;
  className?: string;
  children?: ReactNode;
  onMapClick?: (lngLat: { lng: number; lat: number }) => void;
}

export function Map({
  center = [88.2636, 27.036],
  zoom = 10,
  className,
  children,
  onMapClick,
}: MapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapInstance, setMapInstance] = useState<maplibregl.Map | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const { theme } = useTheme();
  const onMapClickRef = useRef(onMapClick);
  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const instance = new maplibregl.Map({
      container: containerRef.current,
      style: theme === "dark" ? DARK_STYLE : LIGHT_STYLE,
      center,
      zoom,
      attributionControl: false,
    });

    instance.on("load", () => {
      setIsLoaded(true);
    });

    instance.on("click", (e: maplibregl.MapMouseEvent) => {
      onMapClickRef.current?.({ lng: e.lngLat.lng, lat: e.lngLat.lat });
    });

    mapRef.current = instance;
    setMapInstance(instance);

    return () => {
      instance.remove();
      mapRef.current = null;
      setMapInstance(null);
      setIsLoaded(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mapRef.current) return;
    setIsLoaded(false);
    mapRef.current.setStyle(theme === "dark" ? DARK_STYLE : LIGHT_STYLE);
    mapRef.current.once("styledata", () => setIsLoaded(true));
  }, [theme]);

  return (
    <MapContext.Provider value={{ map: mapInstance, isLoaded }}>
      <div className={cn("relative h-full w-full overflow-hidden", className)}>
        <div ref={containerRef} className="h-full w-full" />
        {children}
      </div>
    </MapContext.Provider>
  );
}

export function MapControls({
  showZoom = true,
  showCompass = true,
  center,
  zoom,
}: {
  showZoom?: boolean;
  showCompass?: boolean;
  center?: [number, number];
  zoom?: number;
}) {
  const { map } = useMap();

  return (
    <div className="absolute bottom-4 right-4 z-10 flex flex-col gap-1.5">
      {showZoom && (
        <div className="flex flex-col overflow-hidden rounded-[10px] border border-border bg-surface-card shadow-md">
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => map?.zoomIn({ duration: 250 })}
            className="flex h-9 w-9 items-center justify-center border-b border-border-card text-evergreen hover:bg-surface"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => map?.zoomOut({ duration: 250 })}
            className="flex h-9 w-9 items-center justify-center text-evergreen hover:bg-surface"
          >
            <Minus className="h-4 w-4" />
          </button>
        </div>
      )}
      {showCompass && (
        <button
          type="button"
          aria-label="Reset bearing and center"
          onClick={() => {
            if (!map) return;
            map.flyTo({
              center: center ?? map.getCenter().toArray(),
              zoom: zoom ?? map.getZoom(),
              bearing: 0,
              pitch: 0,
            });
          }}
          className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-border bg-surface-card text-evergreen shadow-md hover:bg-surface"
        >
          {center ? (
            <LocateFixed className="h-4 w-4" />
          ) : (
            <Compass className="h-4 w-4" />
          )}
        </button>
      )}
    </div>
  );
}

export function MapMarker({
  longitude,
  latitude,
  children,
  onClick,
}: {
  longitude: number;
  latitude: number;
  children?: ReactNode;
  onClick?: () => void;
}) {
  const { map } = useMap();
  const [markerEl] = useState<HTMLDivElement | null>(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("div");
    el.className = "cursor-pointer";
    return el;
  });
  const onClickRef = useRef(onClick);
  useEffect(() => {
    onClickRef.current = onClick;
  }, [onClick]);

  useEffect(() => {
    if (!map || !markerEl) return;
    const handleClick = (e: MouseEvent) => {
      e.stopPropagation();
      onClickRef.current?.();
    };
    markerEl.addEventListener("click", handleClick);

    const marker = new maplibregl.Marker({ element: markerEl })
      .setLngLat([longitude, latitude])
      .addTo(map);

    return () => {
      markerEl.removeEventListener("click", handleClick);
      marker.remove();
    };
  }, [map, markerEl, longitude, latitude]);

  if (!markerEl) return null;
  return createPortal(children, markerEl);
}

export function MarkerContent({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={cn("relative", className)}>{children}</div>;
}

export function MapRoute({
  coordinates,
  color = "#102D25",
  width = 4,
}: {
  coordinates: [number, number][];
  color?: string;
  width?: number;
}) {
  const { map, isLoaded } = useMap();
  const id = useId().replace(/:/g, "");
  const sourceId = `route-src-${id}`;
  const layerId = `route-layer-${id}`;

  useEffect(() => {
    if (!map || !isLoaded || coordinates.length < 2) return;

    const geojson = {
      type: "Feature" as const,
      properties: {},
      geometry: {
        type: "LineString" as const,
        coordinates,
      },
    };

    if (map.getSource(sourceId)) {
      (map.getSource(sourceId) as maplibregl.GeoJSONSource).setData(geojson);
    } else {
      map.addSource(sourceId, { type: "geojson", data: geojson });
      map.addLayer({
        id: layerId,
        type: "line",
        source: sourceId,
        layout: {
          "line-join": "round",
          "line-cap": "round",
        },
        paint: {
          "line-color": color,
          "line-width": width,
          "line-opacity": 0.9,
        },
      });
    }

    return () => {
      if (map.getLayer(layerId)) map.removeLayer(layerId);
      if (map.getSource(sourceId)) map.removeSource(sourceId);
    };
  }, [map, isLoaded, coordinates, color, width, sourceId, layerId]);

  return null;
}
