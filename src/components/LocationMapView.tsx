/// <reference types="google.maps" />
import React, { useEffect, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { MapPin } from 'lucide-react';
import { EmployeeRecord } from '@/src/lib/blueprint';
import { GOOGLE_MAPS_API_KEY, formatMapsHref } from '@/src/lib/location';

export interface EmployeeMapMarkerProps {
  employee: EmployeeRecord;
  isSelected: boolean;
  onSelect: (emp: EmployeeRecord) => void;
  onClose: () => void;
}

const EmployeeMapMarker: React.FC<EmployeeMapMarkerProps> = ({
  employee,
  isSelected,
  onSelect,
  onClose,
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const lat = employee.lastLocationLat ?? 0;
  const lng = employee.lastLocationLng ?? 0;
  const isClockedIn = employee.currentStatus === 'clocked_in';

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat, lng }}
        title={`${employee.displayName} (${isClockedIn ? 'Clocked In' : 'Clocked Out'})`}
        onClick={() => onSelect(employee)}
      >
        <Pin
          background={isClockedIn ? '#15803d' : '#334155'}
          borderColor={isClockedIn ? '#14532d' : '#0f172a'}
          glyphColor="#ffffff"
        />
      </AdvancedMarker>

      {isSelected && marker && (
        <InfoWindow anchor={marker} maxWidth={260} onCloseClick={onClose}>
          <div className="p-1 text-slate-900 space-y-1">
            <div className="text-xs font-bold">{employee.displayName}</div>
            <div className="text-[11px] text-slate-500">
              {employee.employeeCode} · {employee.department}
            </div>
            <div
              className={`text-[11px] font-semibold ${
                isClockedIn ? 'text-emerald-700' : 'text-slate-600'
              }`}
            >
              {isClockedIn
                ? `Clocked In (${employee.lastClockInPcDisplay || '--'})`
                : `Clocked Out (${employee.lastClockOutPcDisplay || '--'})`}
            </div>
            <div className="text-[11px] text-slate-700 leading-snug">
              {employee.lastLocationLabel || `${lat.toFixed(5)}, ${lng.toFixed(5)}`}
            </div>
            {employee.lastLocationAccuracyM ? (
              <div className="text-[10px] font-mono text-slate-500">
                Accuracy ±{employee.lastLocationAccuracyM}m
              </div>
            ) : null}
          </div>
        </InfoWindow>
      )}
    </>
  );
};

interface MapViewportControllerProps {
  employeesWithLocation: EmployeeRecord[];
  focusedUid: string | null;
}

const MapViewportController: React.FC<MapViewportControllerProps> = ({
  employeesWithLocation,
  focusedUid,
}) => {
  const map = useMap();
  const coreLib = useMapsLibrary('core');

  useEffect(() => {
    if (!map) return;

    if (focusedUid) {
      const target = employeesWithLocation.find((e) => e.uid === focusedUid);
      if (target && target.lastLocationLat !== undefined && target.lastLocationLng !== undefined) {
        map.panTo({ lat: target.lastLocationLat, lng: target.lastLocationLng });
        map.setZoom(16);
        return;
      }
    }

    if (employeesWithLocation.length === 1) {
      const only = employeesWithLocation[0];
      if (only.lastLocationLat !== undefined && only.lastLocationLng !== undefined) {
        map.setCenter({ lat: only.lastLocationLat, lng: only.lastLocationLng });
        map.setZoom(15);
      }
    } else if (employeesWithLocation.length > 1 && coreLib) {
      const bounds = new coreLib.LatLngBounds();
      for (const emp of employeesWithLocation) {
        if (emp.lastLocationLat !== undefined && emp.lastLocationLng !== undefined) {
          bounds.extend({ lat: emp.lastLocationLat, lng: emp.lastLocationLng });
        }
      }
      map.fitBounds(bounds, 60);
    }
  }, [map, coreLib, employeesWithLocation, focusedUid]);

  return null;
};

interface LocationMapViewProps {
  employees: EmployeeRecord[];
  focusedUid: string | null;
  onFocusEmployee: (uid: string | null) => void;
}

export const LocationMapView: React.FC<LocationMapViewProps> = ({
  employees,
  focusedUid,
  onFocusEmployee,
}) => {
  const [selectedUid, setSelectedUid] = useState<string | null>(focusedUid);

  useEffect(() => {
    if (focusedUid) {
      setSelectedUid(focusedUid);
    }
  }, [focusedUid]);

  const employeesWithLocation = employees.filter(
    (emp) =>
      emp.hasLastLocation &&
      typeof emp.lastLocationLat === 'number' &&
      typeof emp.lastLocationLng === 'number'
  );

  const defaultCenter =
    employeesWithLocation.length > 0
      ? {
          lat: employeesWithLocation[0].lastLocationLat!,
          lng: employeesWithLocation[0].lastLocationLng!,
        }
      : { lat: 14.5995, lng: 120.9842 };

  if (employeesWithLocation.length === 0) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-xl px-6 py-10 text-center">
        <MapPin className="w-7 h-7 text-slate-300 mx-auto mb-2.5" />
        <p className="text-sm font-medium text-slate-900">No employee GPS locations synced yet</p>
        <p className="text-xs text-slate-500 mt-1">
          Pins will appear here automatically when employees Time In or Time Out with location
          enabled.
        </p>
      </div>
    );
  }

  if (!GOOGLE_MAPS_API_KEY) {
    return (
      <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 space-y-3">
        <p className="text-xs font-medium text-slate-600">
          Synced Employee Coordinates ({employeesWithLocation.length})
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {employeesWithLocation.map((emp) => (
            <a
              key={emp.uid}
              href={formatMapsHref(emp.lastLocationLat!, emp.lastLocationLng!)}
              target="_blank"
              rel="noopener noreferrer"
              className="border border-slate-200 rounded-lg p-3 hover:border-slate-400 transition-colors block"
            >
              <div className="text-xs font-semibold text-slate-900">{emp.displayName}</div>
              <div className="text-xs text-slate-600 mt-0.5 truncate">
                {emp.lastLocationLabel || `${emp.lastLocationLat}, ${emp.lastLocationLng}`}
              </div>
            </a>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Synced Employee Locations</h3>
          <p className="text-xs text-slate-500">
            {employeesWithLocation.length} employee{employeesWithLocation.length === 1 ? '' : 's'}{' '}
            with recorded GPS coordinates
          </p>
        </div>
        {focusedUid && (
          <button
            type="button"
            onClick={() => {
              setSelectedUid(null);
              onFocusEmployee(null);
            }}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2"
          >
            Show All Pins
          </button>
        )}
      </div>

      <div className="w-full h-[380px]">
        <APIProvider apiKey={GOOGLE_MAPS_API_KEY} libraries={['marker']} language="en">
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultCenter={defaultCenter}
            defaultZoom={13}
            gestureHandling="greedy"
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            style={{ width: '100%', height: '100%' }}
          >
            <MapViewportController
              employeesWithLocation={employeesWithLocation}
              focusedUid={focusedUid}
            />
            {employeesWithLocation.map((emp) => (
              <EmployeeMapMarker
                key={emp.uid}
                employee={emp}
                isSelected={selectedUid === emp.uid}
                onSelect={(selected) => {
                  setSelectedUid(selected.uid);
                  onFocusEmployee(selected.uid);
                }}
                onClose={() => {
                  setSelectedUid(null);
                  onFocusEmployee(null);
                }}
              />
            ))}
          </GoogleMap>
        </APIProvider>
      </div>
    </div>
  );
};
