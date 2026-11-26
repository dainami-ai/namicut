import React from 'react';
import {createRoot} from 'react-dom/client';
import {MotionPlayer} from '../apps/desktop/renderer/motion-player';
const test=window as any,root=createRoot(document.getElementById('root')!);
test.renderPreview=(playing=false)=>root.render(<MotionPlayer motion={test.motion} time={1} playing={playing} rate={1} onStatus={status=>{test.previewStatus=status}}/>);
test.renderPreview();
