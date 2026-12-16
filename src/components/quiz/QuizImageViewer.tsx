"use client";

import React, { useEffect, useState } from "react";

interface QuizImageViewerProps {
  imageUrl: string;
  imageAlt?: string;
  imageCaption?: string;
  compact?: boolean;
}

export default function QuizImageViewer({
  imageUrl,
  imageAlt,
  imageCaption,
  compact = false,
}: QuizImageViewerProps) {
  const [isZoomed, setIsZoomed] = useState(false);

  useEffect(() => {
    if (!isZoomed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setIsZoomed(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isZoomed]);

  const altText = imageAlt || imageCaption || "Hình vẽ kỹ thuật minh họa câu hỏi";

  return (
    <>
      <div className={`quiz-image-frame ${compact ? "compact" : ""}`}>
        <div className="quiz-image-toolbar">
          <span className="quiz-image-badge">
            <i className="fa-solid fa-compass-drafting" />
            <span>Sơ đồ / Biểu đồ kỹ thuật</span>
          </span>
          <button
            type="button"
            className="quiz-image-zoom-btn"
            onClick={(e) => {
              e.stopPropagation();
              setIsZoomed(true);
            }}
            title="Phóng to toàn màn hình"
          >
            <i className="fa-solid fa-magnifying-glass-plus" />
            <span>Phóng to</span>
          </button>
        </div>

        <button
          type="button"
          className="quiz-image-stage"
          onClick={(e) => {
            e.stopPropagation();
            setIsZoomed(true);
          }}
          aria-label="Phóng to hình minh họa kỹ thuật"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageUrl} alt={altText} className="quiz-image-svg" loading="lazy" />
        </button>

        {imageCaption && <div className="quiz-image-caption">{imageCaption}</div>}
      </div>

      {isZoomed && (
        <div
          className="quiz-lightbox-overlay"
          onClick={(e) => {
            e.stopPropagation();
            setIsZoomed(false);
          }}
        >
          <div className="quiz-lightbox-content" onClick={(e) => e.stopPropagation()}>
            <div className="quiz-lightbox-header">
              <span>{imageCaption || "Bản vẽ kỹ thuật chi tiết"}</span>
              <button
                type="button"
                className="quiz-lightbox-close"
                onClick={() => setIsZoomed(false)}
                title="Đóng (Esc)"
              >
                <i className="fa-solid fa-xmark" />
              </button>
            </div>
            <div className="quiz-lightbox-body">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imageUrl} alt={altText} className="quiz-lightbox-img" />
            </div>
            <div className="quiz-lightbox-footer">
              Nhấn <kbd>Esc</kbd> hoặc click bên ngoài để đóng
            </div>
          </div>
        </div>
      )}
    </>
  );
}
