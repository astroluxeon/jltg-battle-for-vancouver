import React, {useState, useEffect, useMemo} from 'react';
import {io} from 'socket.io-client';
import {TransformWrapper, TransformComponent} from "react-zoom-pan-pinch";
import {Region, Team} from '../../shared/types';
import {vancouverMapData} from './map-data';
import {SERVER_URL} from './server-url';
import './Map.css';

// The source paths use equal steps in latitude and longitude. At Vancouver's
// latitude, one degree of longitude covers less ground than one of latitude.
const latitudeScale = 1 / Math.cos(49.25 * Math.PI / 180);
const mapWidth = 800;
const mapHeight = 385 * latitudeScale;

export default function Map({gameId}: {gameId: string}) {
  const API_BASE_URL = `${SERVER_URL}/api/games/${encodeURIComponent(gameId)}`;
  const [regions, setRegions] = useState<Region[]>([]);
  const [selectedRegion, setSelectedRegion] = useState<Region | null>(null);

  useEffect(() => {
    const socket = io(SERVER_URL || window.location.origin, {auth: {gameId}});

    socket.on('gameStateUpdate', (data) => {
      setRegions(data.regions);
      setSelectedRegion(currentSelected => {
        if (!currentSelected) return null;
        return data.regions.find((r: Region) => r.id === currentSelected.id) || null;
      });
    });

    return () => {
      socket.disconnect();
    };
  }, [gameId]);

  const redScore = useMemo(() => {
    return regions.filter(r => r.team === 'RED').length;
  }, [regions]);
  const blueScore = useMemo(() => {
    return regions.filter(r => r.team === 'BLUE').length;
  }, [regions]);

  const updateRegion = (url: string) => {
    if (selectedRegion) {
      fetch(`${API_BASE_URL}/regions/${selectedRegion.id}/${url}`, { method: 'POST' });
    }
  };

  const handleClaim = (event: React.MouseEvent<SVGElement>) => {
    const target = event.target as SVGElement;
    if (target.id && target.id !== 'vancouver-neighborhoods') {
      const clickedRegion = regions.find(r => r.id === target.id);
      if (clickedRegion) {
        setSelectedRegion(clickedRegion);
      }
    }
  };

  const handleTeamSelect = (team: Team) => {
    updateRegion(`claim?team=${team}`);
    setSelectedRegion(null);
  };

  const handleLock = () => {
    switch (selectedRegion?.lock) {
      case "NONE":
        updateRegion(`lock?lock=LOCK`);
        break;
      case "LOCK":
        updateRegion(`lock?lock=BATTLE`);
        break;
      case "BATTLE":
        updateRegion(`lock?lock=NONE`);
        break;
    }
  };

  const getRegionColor = (id: string) => {
    const region = regions.find(r => r.id === id);
    if (!region || region.team === 'NONE') return region === selectedRegion ? 'darkgray' : 'lightgray';
    if (region.team === 'RED') return region === selectedRegion ? 'darkred' : 'red';
    if (region.team === 'BLUE') return region === selectedRegion ? 'darkblue' : 'blue';
    return 'lightgray';
  };

  const getRegionOpacity = (id: string) => {
    const region = regions.find(r => r.id === id);
    if (region === selectedRegion) return 1.0;
    return region?.lock !== 'NONE' ? 1.0 : 0.6;
  }

  const zoomButtonStyle = {
    width: '40px', height: '40px', borderRadius: '20px',
    backgroundColor: 'rgba(255, 255, 255, 0.85)', backdropFilter: 'blur(10px)',
    border: 'none', boxShadow: '0 4px 10px rgba(0,0,0,0.1)',
    fontSize: '20px', fontWeight: 'bold', color: '#475569',
    cursor: 'pointer', display: 'flex', justifyContent: 'center', alignItems: 'center'
  };

  return (
    <div className="map-panel">
      <TransformWrapper
        initialScale={1}
        minScale={1}
        maxScale={5}
        centerOnInit
        wheel={{ step: 0.01 }}
      >
        {({ zoomIn, zoomOut, resetTransform }) => (
          <React.Fragment>
            <div className="map-toolbar">
              <div className="map-score">
                <span style={{ color: '#dc2626' }}>🔴 {redScore}</span>
                <span style={{ color: '#cbd5e1' }}>|</span>
                <span style={{ color: '#2563eb' }}>{blueScore} 🔵</span>
              </div>
              <div className="map-zoom">
                <button aria-label="Zoom in" onClick={() => zoomIn()} style={zoomButtonStyle}>+</button>
                <button aria-label="Zoom out" onClick={() => zoomOut()} style={zoomButtonStyle}>-</button>
                <button aria-label="Reset zoom" onClick={() => resetTransform()} style={{...zoomButtonStyle, fontSize: '16px'}}>↺</button>
              </div>
            </div>

            <TransformComponent
              wrapperClass="map-viewport"
              wrapperStyle={{ width: '100%', aspectRatio: `${mapWidth} / ${mapHeight}` }}
              contentStyle={{ width: '100%', height: '100%' }}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox={`0 0 ${mapWidth} ${mapHeight}`}
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ width: '100%', height: '100%' }}
              >
                <g
                  id="vancouver-neighborhoods"
                  transform={`scale(1 ${latitudeScale})`}
                  fill="lightgray"
                  stroke="white"
                  strokeWidth="1.5"
                  style={{ cursor: 'pointer' }}
                  onClick={handleClaim}
                >
                  {vancouverMapData.map((region) => (
                    <path
                      key={region.id}
                      id={region.id}
                      d={region.path}
                      vectorEffect="non-scaling-stroke"
                      fill={getRegionColor(region.id)}
                      opacity={getRegionOpacity(region.id)}
                      style={{ transition: 'fill 0.2s ease, opacity 0.2s ease' }}
                    />
                  ))}
                </g>

                <g id="locks" style={{ pointerEvents: 'none' }}>
                  {regions.filter(r => r.lock !== 'NONE').map(region => {
                    const data = vancouverMapData.find(r => r.id === region.id);
                    if (!data) return null;
                    return (
                      <text
                        key={`lock-${region.id}`}
                        x={data.lockX}
                        y={data.lockY * latitudeScale}
                        fontSize="22"
                        textAnchor="middle"
                      >
                        {region.lock !== 'NONE' ? region.lock === 'BATTLE' ? '⚔️' : '🔒' : ''}
                      </text>
                    );
                  })}
                </g>
              </svg>
            </TransformComponent>
          </React.Fragment>
        )}
      </TransformWrapper>

      {selectedRegion && (
        <div className="map-region" style={{
          backgroundColor: 'rgba(255, 255, 255, 0.90)',
          backdropFilter: 'blur(12px)',
          WebkitBackdropFilter: 'blur(12px)',
          borderRadius: '24px',
          boxShadow: '0 10px 25px rgba(0,0,0,0.15)',
          zIndex: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
          boxSizing: 'border-box'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
              <h2 style={{ margin: 0, fontSize: '24px', color: '#1e293b', lineHeight: '1.2', textAlign: 'left', flex: 1 }}>
                {selectedRegion.name}
              </h2>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                <button
                  onClick={handleLock}
                  style={{
                    margin: 0,
                    padding: '6px 12px',
                    fontSize: '14px',
                    fontWeight: 'bold',
                    color: selectedRegion.lock !== 'NONE' ? '#b91c1c' : '#15803d',
                    backgroundColor: selectedRegion.lock !== 'NONE' ? '#fee2e2' : '#dcfce7',
                    border: 'none',
                    borderRadius: '9999px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
                  }}
                >
                  {selectedRegion.lock !== 'NONE' ? (selectedRegion.lock === 'BATTLE' ? ' ⚔️ ' : ' 🔒 ') : ' 🔓 '}
                </button>
              </div>
            </div>

            <button
              onClick={() => setSelectedRegion(null)}
              style={{
                width: '32px', height: '32px', borderRadius: '16px',
                border: 'none', backgroundColor: '#e2e8f0', color: '#475569',
                fontWeight: 'bold', cursor: 'pointer',
                flexShrink: 0,
                marginLeft: '12px'
              }}
            >
              ✕
            </button>
          </div>

          <div className="map-claim-actions">
            <button
              onClick={() => handleTeamSelect('RED')}
              disabled={selectedRegion.lock !== 'NONE'}
              style={{
                flex: 1, borderRadius: '9999px', border: 'none',
                backgroundColor: selectedRegion.lock !== 'NONE' ? '#fca5a5' : '#ef4444',
                color: 'white', fontWeight: 'bold', fontSize: '14px',
                cursor: selectedRegion.lock !== 'NONE' ? 'not-allowed' : 'pointer',
                boxShadow: selectedRegion.lock !== 'NONE' ? 'none' : '0 4px 0 #b91c1c'
              }}
            >
              Red Claim
            </button>
            <button
              onClick={() => handleTeamSelect('BLUE')}
              disabled={selectedRegion.lock !== 'NONE'}
              style={{
                flex: 1, borderRadius: '9999px', border: 'none',
                backgroundColor: selectedRegion.lock !== 'NONE' ? '#93c5fd' : '#3b82f6',
                color: 'white', fontWeight: 'bold', fontSize: '14px',
                cursor: selectedRegion.lock !== 'NONE' ? 'not-allowed' : 'pointer',
                boxShadow: selectedRegion.lock !== 'NONE' ? 'none' : '0 4px 0 #1d4ed8'
              }}
            >
              Blue Claim
            </button>
            <button
              onClick={() => handleTeamSelect('NONE')}
              disabled={selectedRegion.lock !== 'NONE'}
              style={{
                flex: 1, borderRadius: '9999px', border: 'none',
                backgroundColor: selectedRegion.lock !== 'NONE' ? '#e2e8f0' : '#cbd5e1',
                color: '#475569', fontWeight: 'bold', fontSize: '14px',
                cursor: selectedRegion.lock !== 'NONE' ? 'not-allowed' : 'pointer',
                boxShadow: selectedRegion.lock !== 'NONE' ? 'none' : '0 4px 0 #94a3b8'
              }}
            >
              Reset
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
