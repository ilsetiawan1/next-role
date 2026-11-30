import { ImageResponse } from "next/og";

export const alt = "NextRole — Asisten Cerdas Pencarian Kerja & Pelacak Lamaran";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          background: "linear-gradient(135deg, #0369A1 0%, #0284C7 48%, #38BDF8 100%)",
          color: "#FFFFFF",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "14px",
              padding: "10px 22px",
              borderRadius: "999px",
              background: "rgba(255, 255, 255, 0.16)",
              border: "1px solid rgba(255, 255, 255, 0.3)",
              fontSize: "24px",
              fontWeight: 700,
              letterSpacing: "-0.02em",
            }}
          >
            <span>nextrole</span>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "10px 22px",
              borderRadius: "999px",
              background: "#D4FF47",
              color: "#0C4A6E",
              fontSize: "20px",
              fontWeight: 700,
            }}
          >
            nextrole.my.id
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px", maxWidth: "920px" }}>
          <div
            style={{
              fontSize: "62px",
              fontWeight: 700,
              lineHeight: 1.12,
              letterSpacing: "-0.03em",
            }}
          >
            Satu ruang tenang untuk kelola lamaranmu
          </div>
          <div
            style={{
              fontSize: "26px",
              lineHeight: 1.45,
              color: "rgba(240, 249, 255, 0.92)",
            }}
          >
            Arsip JD permanen, skor kecocokan CV otomatis, papan Kanban 5 tahap, dan pengingat
            follow-up H+7.
          </div>
        </div>

        <div style={{ display: "flex", gap: "14px" }}>
          {["Smart AI Clipper", "Skor Kecocokan CV", "Kanban 5 Tahap", "Follow-Up H+7"].map(
            (badge) => (
              <div
                key={badge}
                style={{
                  display: "flex",
                  padding: "10px 20px",
                  borderRadius: "999px",
                  background: "rgba(255, 255, 255, 0.92)",
                  color: "#0C4A6E",
                  fontSize: "19px",
                  fontWeight: 600,
                }}
              >
                {badge}
              </div>
            )
          )}
        </div>
      </div>
    ),
    { ...size }
  );
}
