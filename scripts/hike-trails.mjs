/* Trail geometry for the Hike tracker sample recordings.

   Each trail was traced on TomTom Orbis map data: the footpaths
   (`roads` source-layer, category `path`) in the vector tiles were joined
   into a graph and the shortest walk between the trailhead, one hut and
   the top was taken — so every track follows a path drawn on the
   TomTom map. Elevation per vertex comes from TomTom's elevation tiles
   (src/map/elevation.js). Simplified at 2 m.

   Encoding: Google polyline algorithm over triples (lat·1e5, lng·1e5,
   elevation in whole metres), each delta-encoded. */

export const TRAILS = {
  fuji: {
    name: 'Mount Fuji · Yoshida trail',
    via: ['Fuji Subaru Line 5th Station', 'Tomoe-kan (8th station)', 'Crater rim, Kusushi shrine'],
    poly: 'gz_wEclwmYwoClAa@Kf@W?zBaC?Tq@DJ_AFNa@@hAgB@~@mC@z@eEF~AmGHfAiGVRs@AAyBPLw@C?e@BFQALIGVe@Er@}@GfAEY|Ai@FvAaAGdAeAYz@g@OpAwAGtBkAQvAmBSlAw@_@J]EE_@DBUATq@O^q@MLo@ABs@BHa@EVo@ITWGJ[AR{B@d@ZO`@dB[HLEn@i@ODx@Gj@gAIx@DWnEUq@FBC]zAOH@AhAYSIfBWp@e@ITYAf@WKz@EUIp@G|@WQO`BSjA]SSfBUzAg@UBHC_@~AOBFAvAKY?JCMx@K@HCtAIYd@WAU~@MXWAVAEIf@Il@AOPFGQR?Qn@EXMEd@EMQrAOh@KKl@BSTEG\\o@?ZMIXLOLRKm@v@HLPKDVINMC@REZSGFNGXUIOr@AXr@Wh@IWj@]Qp@Ja@QZBETAFJEF@EXEMRMGJBGDHEYj@D@d@?LJIN?IHMEHLED?CPOKVAMAb@ADHEPAILHGh@a@WNTI\\JQd@EUXBKp@_ASX\\OTLMjAM_@FTI@^E`@v@Y`@QQr@d@a@Df@O^j@]ARAL\\K?VAPVMb@_@QVAMHRG@l@GV\\OVJOXEM@G?\\KOd@EOGd@EDBCNWAA\\GBBCTQE@BAI|AQ@d@GF`@IDDEJAE\\[Kb@OM?fAO^MM@b@GTWID@AAl@IBDAXc@IBf@IpAw@a@H?EAVEzAsA_@jAqB]HLG`@|Bg@TbBa@OjBMFJE@\\Eb@g@MVIMJMC?nAOB\\EHPIT]IXGOBn@Ib@GWZc@IHw@DJICPRMOd@?FPGFBC`@w@?NZM`@TOW|@MJFGb@EE@DCUTABHEr@NQp@b@YCJCc@XEINCn@FMY`@EAHC|AEOb@ZQcAn@Gn@PQa@R??HAn@LSBJEUHB@LCVFKb@TQ@JEOL?@FAXBIKTCx@\\_@@FEOTA@JE`@AK@JCUP??PEb@AMQl@Ih@DQUZAAVGLU@T@IFLGE`@KT?GXHMQ^E\\FOVCGCPEUXCFHEd@BQARGOP?HPMPNOCPEXTQj@|@m@LJIP@Gf@CG@HC[j@GW|@GVU?BFAb@G@vBgA@FJ@^c@C`@WAt@kAI`AIHb@U@xA]O',
  },
  paine: {
    name: 'Torres del Paine · Base Torres',
    via: ['Refugio Central', 'Refugio Chileno', 'Mirador Base Torres'],
    poly: 'bfavHftv{LuGEHAD^@rA|B@FdG?GfC@PbEGpA]DL[@LG?TD?T`@?|Cs@HbAB@VU@`@r@Ax@~@@`@A@\\[?v@f@Bp@P?l@h@@`@N@d@h@?`Ax@Bb@nAAt@z@@lC~ABx@~@?tAbA?f@NAVV?TFAxAx@APb@@bAnA@J^?\\T?|@|BCfAxB?xArBBRd@@p@bDAl@vFAD~@?Td@?Et@A@xBILxFG\\~A?L~ABVnAD`@hADP`BC@r@CHdA?ChAEt@xCFHL@dAZ?Xd@Cl@`@IzCt@M^??PHADLC]f@GWr@GWvBC@j@?m@vCC]n@?_@jAKiAn@OId@G?z@IOp@KeAtCWQNAY@AiCx@?y@@Cw@LCsBl@IsCpCWq@pAMMr@G?b@AIbAKSXGaEnBi@sAd@G_AvBKqAfBQiBpA[]b@Ka@REgAfBYaAHKeCjA_@wC|@YOREsBpA_@Kp@MDZEdAz@Id@x@G@PCa@LEo@BG_@`@MqAp@Ui@NEwBxA]IREgA|@UgAd@Ms@vAQy@bAEUR?mAf@LgAxA?q@|AIe@ZFu@|AACZABz@GQ~@H]l@LWz@@}@zAL_A`EJk@|DByAfCd@I^?m@pADg@NFWn@K]j@K}@l@AM|@Oy@j@?WdAM?NCHLGOv@Gq@ZLS\\AYRD_BE^e@f@BKV?IF?o@WT{Af@JWA@IP?c@JASbA?I@?Mm@@KM@g@OCa@x@AwAlAM[d@?[pBF]|@@i@TG]DIMECEXAEMAEDCLb@Fu@hASKb@@G~@F_@rAA[d@Gc@|ADqAlBAu@jB@s@t@G]CEMFACp@B_@d@CCZAJr@EMXAMv@AJd@G?rAMDp@Ga@fFMo@zA?QfAE_ArB@Sv@@A~@EM`AC@pBO\\xB[WV?e@GFg@m@HUiAP[J@ITCCf@Gi@lBO_@|@Ek@N?a@h@CPdBMYNCo@ODQP?mA|GUe@N?Uz@IyAb@BsAnAE}AlFGW`BGc@b@F}@hEWgA^LoAhFWQ\\Ag@p@@eBzDY{@`CEcADDg@`AMYEB[b@EBv@MQNAGh@Gg@f@AKn@C?f@Eo@t@?e@@DOG@_@l@@OpBOg@JAW^GHh@M}@^AW?BW]Fs@}BHaAM@YJAc@h@A_@x@@y@z@JIr@@HdCEChAEY~@Ck@xCUo@lEg@WxCa@Wv@COz@K@tB_@GtAKHhC]V`AUP\\Ir@fA_@v@f@_@Nd@KfAjBm@ZAMMWHXOOMQF`@GUDSCJIGP?IVVOn@lB[fA|Bk@l@h@YLXG@f@AQND?J?X^QIh@CLr@OCd@ESf@GYP?cAV@]\\C[l@EIZAC^GJdAQEV@WHBo@QLwAENGRAYP@CHAJRCBZ?CjA@j@j@ATn@B',
  },
  kinabalu: {
    name: "Mount Kinabalu · Summit trail",
    via: ['Timpohon Gate', 'Laban Rata', "Low's Peak"],
    poly: 'erxc@ybjfUqrBmATZkBBH_AGG_AF]QIOWi@YKg@If@w@R@]EOg@WQOOAs@IUc@U`@ARh@INFSEOOK@SILQEH_@Mt@}@A@e@MUYW[wA]MMEw@?Yo@Y@CFCJh@MKt@GIJ?SHEGNBOL@iAASQDEaAG[eA\\USPEg@LIm@EMsAo@c@SAEQQEo@MKYOEWAC[UG}@YKkAg@UkAh@K_@@CWH@c@EE]WIy@MIa@DEYNAU@Co@PAi@DIyBe@u@}@FYmASg@YVIUQMOBGaAKWQFESEIi@JUmAk@g@c@g@M[IIUYEq@YGOO?[I@i@g@@[G@k@u@Ok@wASASEM_@CEoASp@s@Sd@KAHIACQMDSKGUOZk@SEWQDSKRDFDECE]Q`@QMf@@CS[Kk@oAk@CUKg@_@WAMGHG?Jc@KEWIIKE]OOEKG]QOA_@IEWILED@i@IQ_@S`@m@D?YIGYOKLAI@EGWOAmAa@O[Qi@k@i@FM?CaAYDOAN?FFG@So@a@DWEGg@MMGG_@DMYQOm@EUMSGa@GOYUIGMC@]?IWECiAAIOAW?Mo@MWIDCERE[DGKICK]A@QDg@?IOG?kBVGYJ?YACUKIaAKSOUKOFAw@AUUGGmAcAq@IWEIEEc@EMWLCg@CGkAgAu@Gy@_@CIGI?CESM@KEEMIBs@Wm@sAq@MoAWOa@K?_@?EQ?_AXS_@DGkA?UiAUYi@o@Iw@MWOQAg@SEwAIO]O?iA@Eg@GC_@H?]CGS[QBUGAIC]MMOOICOEOIEKAEYLAUGGq@COy@Q]Y@Gm@LC[GGQKGe@q@OCUGIOGWIGy@_A_@UIGc@AKa@OMGD?SKE_AOOsAJYo@PKsAM]YHGc@AK_Ac@c@{@CWISGYAM[IQOSIiAUk@q@AW[KOS@GGYGuACa@WRESDCo@SOUXB_B_Aa@kAYWuBFe@QCGgBu@{@uDqCwCq@_@i@c@M]c@@UsAn@e@Q@IKEGg@m@YYGMYNKcAlAk@YFMQQKm@iA[UKQc@d@a@s@Pe@YVQIZEYd@QAh@?o@jA[a@fAYD|AQh@~B_@?\\KyBxDsBAVIHh@QG`AWMp@Qw@~Ac@e@l@QWTKgL`CkCkCb@k@kD`@i@oB^ScBj@Q{Ar@[kDbAe@{@h@Bs@t@A_@p@O_@xA[q@n@Yo@fAM}Au@[[G@',
  },
};

/** Decode a trail into [[lng, lat, ele], …]. */
export function decodeTrail(poly) {
  const out = [];
  let i = 0, lat = 0, lng = 0, ele = 0;
  const next = () => {
    let result = 0, shift = 0, b;
    do { b = poly.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    return (result & 1) ? ~(result >> 1) : (result >> 1);
  };
  while (i < poly.length) {
    lat += next(); lng += next(); ele += next();
    out.push([lng / 1e5, lat / 1e5, ele]);
  }
  return out;
}
