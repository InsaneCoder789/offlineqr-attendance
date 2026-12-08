import type { GuideArt } from "@/lib/page-guides";
import styles from "./page-guide.module.css";

const box = (width: string, height: string) => ({ width, height });
const range = (count: number) => Array.from({ length: count }, (_, index) => index);
// A fixed 7 x 7 pattern that reads as a QR code.
const QR = "1110111101010111101010001000111011101011101110101";

/** Small drawings that stand in for the real parts of a page. */
export function PageGuideArt({ art }: { art: GuideArt }) {
  switch (art) {
    case "hero": return <span className={`${styles.art} ${styles.column}`}><b style={box("60%", "0.7rem")} /><b style={box("40%", "0.45rem")} /><em style={box("45%", "1rem")} /></span>;
    case "toggle": return <span className={styles.art}><em style={box("2rem", "1rem")} /><b style={box("55%", "0.5rem")} /></span>;
    case "timeline": return <span className={`${styles.art} ${styles.column}`}>{range(3).map((i) => <span key={i} style={{ display: "flex", gap: "0.3rem" }}>{i === 0 ? <em style={box("0.6rem", "0.6rem")} /> : <b style={box("0.6rem", "0.6rem")} />}<b style={box(`${80 - i * 15}%`, "0.6rem")} /></span>)}</span>;
    case "stats": return <span className={styles.art} style={{ flexWrap: "wrap" }}>{range(4).map((i) => <b key={i} style={{ ...box("2.4rem", "2rem"), display: "grid", placeItems: "center" }}><em style={box("1rem", "0.5rem")} /></b>)}</span>;
    case "cards": return <span className={styles.art}>{range(3).map((i) => <b key={i} style={{ ...box("30%", "2.5rem"), borderTop: "0.4rem solid #0b7d44" }} />)}</span>;
    case "table": return <span className={`${styles.art} ${styles.column}`}>{range(4).map((i) => <span key={i} style={{ display: "flex", gap: "0.3rem" }}><b style={box("50%", "0.4rem")} /><b style={box("25%", "0.4rem")} />{i === 2 ? <s style={box("1rem", "0.4rem")} /> : <em style={box("1rem", "0.4rem")} />}</span>)}</span>;
    case "qr": return <span className={styles.art}><span style={{ display: "grid", gridTemplateColumns: "repeat(7, 0.5rem)", gridAutoRows: "0.5rem" }}>{[...QR].map((cell, i) => <i key={i} style={{ background: cell === "1" ? "#0e1a14" : "transparent" }} />)}</span></span>;
    case "action": return <span className={styles.art}><em style={box("4rem", "1.1rem")} /><b style={box("3rem", "1.1rem")} /></span>;
    case "search": return <span className={styles.art}><b style={{ ...box("65%", "1.2rem"), borderRadius: "1rem" }} /><em style={box("2.5rem", "1.2rem")} /></span>;
    case "person": return <span className={`${styles.art} ${styles.column}`} style={{ alignItems: "center" }}><em style={{ ...box("2rem", "2rem"), borderRadius: "50%" }} /><b style={box("70%", "0.5rem")} /><b style={box("45%", "0.4rem")} /></span>;
    case "form": return <span className={`${styles.art} ${styles.column}`}><b style={box("100%", "0.8rem")} /><b style={box("100%", "0.8rem")} /><em style={box("35%", "0.8rem")} /></span>;
  }
}
