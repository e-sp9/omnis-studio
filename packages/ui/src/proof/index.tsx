// PROOF design for Omnis Studio, shared by the Web Studio and the desktop
// app. The Web Studio imports proof.css, which brings in tokens.css,
// parts.css, board.css and plate.css; the desktop app imports those four
// itself. Both import fonts.css.
export { Board, ballAt, cornerClip, cornerPath, dialAt, neighbour, voiceClip, type BoardFirmware, type CaseColor, type Selection } from "./Board";
export { Wedge, Dot, LampFigure } from "./parts";
export * from "./labels";
