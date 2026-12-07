"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import {
  createRouteJobPoller,
  submitRouteJob,
} from "./routeOptimizationSubmission";
import type { RouteJobPoller } from "./routeOptimizationSubmission";
import type {
  OptimizationJobStatus,
  RouteMapGeoJsonResponse,
  RouteOptimizationRequestPayload,
} from "@/types/routing";

const STORAGE_ACTIVE_JOB_KEY = "swena_active_route_job";

export interface UseRouteOptimizationOptions {
  autoRecover?: boolean;
  onJobSucceeded?: (jobId: string) => void;
  onJobFailed?: (error: string) => void;
}

function clearStoredJob(): void {
  try {
    sessionStorage.removeItem(STORAGE_ACTIVE_JOB_KEY);
  } catch {
    // Ignore sessionStorage unavailability
  }
}

export function useRouteOptimization(options: UseRouteOptimizationOptions = {}) {
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });
  const autoRecover = options.autoRecover ?? true;

  const [jobId, setJobId] = useState<string | null>(null);
  const [routeMap, setRouteMap] = useState<RouteMapGeoJsonResponse | null>(null);
  const [jobStatus, setJobStatus] = useState<"IDLE" | OptimizationJobStatus>("IDLE");
  const [error, setError] = useState<string | null>(null);
  const [geometryNotice, setGeometryNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPolling, setIsPolling] = useState<boolean>(false);

  const pollerRef = useRef<RouteJobPoller | null>(null);
  const getPoller = useCallback((): RouteJobPoller => {
    if (pollerRef.current === null) {
      pollerRef.current = createRouteJobPoller({
        onStart: (startedJobId) => {
          setJobId(startedJobId);
          setError(null);
          setGeometryNotice(null);
          setRouteMap(null);
          setJobStatus("RUNNING");
        },
        onStatus: (nextStatus) => {
          setJobStatus(nextStatus);
        },
        onPollingChange: (polling) => {
          setIsPolling(polling);
        },
        onSucceeded: (completedJobId, outcome) => {
          setJobStatus(outcome.status);
          setError(null);
          setRouteMap(outcome.mapGeoJson);
          setGeometryNotice(outcome.geometryNotice);
          optionsRef.current.onJobSucceeded?.(completedJobId);
        },
        onFailed: (failedStatus, errorMessage, { clearStorage }) => {
          if (clearStorage) {
            clearStoredJob();
          }
          setJobStatus(failedStatus);
          setRouteMap(null);
          setGeometryNotice(null);
          setError(errorMessage);
          optionsRef.current.onJobFailed?.(errorMessage);
        },
      });
    }
    return pollerRef.current;
  }, []);

  const stopPolling = useCallback(() => {
    getPoller().stop();
  }, [getPoller]);

  const startPolling = useCallback(
    (activeJobId: string) => {
      try {
        sessionStorage.setItem(STORAGE_ACTIVE_JOB_KEY, activeJobId);
      } catch {
        // Ignore sessionStorage unavailability
      }

      if (typeof window !== "undefined" && window.history) {
        const url = new URL(window.location.href);
        url.searchParams.set("job_id", activeJobId);
        url.searchParams.delete("route_id");
        window.history.replaceState({}, "", url.toString());
      }

      getPoller().start(activeJobId);
    },
    [getPoller],
  );

  const submitRouteOptimization = useCallback(
    async (payload: RouteOptimizationRequestPayload): Promise<string | null> => {
      setIsSubmitting(true);
      setError(null);
      setGeometryNotice(null);

      try {
        const newJobId = await submitRouteJob(payload);
        startPolling(newJobId);
        return newJobId;
      } catch (err) {
        console.error("Route submission exception:", err);
        setError(
          err instanceof Error ? err.message : "Failed to submit route optimization request.",
        );
        setJobStatus("FAILED");
        return null;
      } finally {
        setIsSubmitting(false);
      }
    },
    [startPolling],
  );

  useEffect(() => {
    if (autoRecover !== false && getPoller().getActiveJobId() === null && typeof window !== "undefined") {
      const searchParams = new URLSearchParams(window.location.search);
      const urlJobId = searchParams.get("job_id");

      let savedJobId: string | null = null;
      try {
        savedJobId = sessionStorage.getItem(STORAGE_ACTIVE_JOB_KEY);
      } catch {
        // Ignore
      }

      const effectiveJobId = urlJobId || savedJobId;
      if (effectiveJobId) {
        startPolling(effectiveJobId);
      }
    }

    return () => {
      stopPolling();
    };
  }, [autoRecover, getPoller, startPolling, stopPolling]);

  return {
    jobId,
    routeMap,
    jobStatus,
    error,
    geometryNotice,
    isSubmitting,
    isPolling,
    routePersistenceSupported: false,
    submitRouteOptimization,
    startPolling,
    stopPolling,
  };
}
