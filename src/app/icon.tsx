import { ImageResponse } from "next/og";

export const size = {
  width: 32,
  height: 32,
};

export const contentType = "image/png";

export default function AppIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#1D4ED8",
          borderRadius: "7px",
          color: "#FFFFFF",
          fontSize: 16,
          fontWeight: 800,
          letterSpacing: "-0.04em",
        }}
      >
        ĐH
      </div>
    ),
    {
      ...size,
    }
  );
}
