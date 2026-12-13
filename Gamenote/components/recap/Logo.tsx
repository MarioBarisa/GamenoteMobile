import {G, Path} from "react-native-svg";

export function Logo({x = 0, y = 0, width, height, color, opacity = 1}: {
    x?: number; y?: number; width: number; height: number; color: string; opacity?: number;
}) {
    const scale = Math.min(width / 896, height / 722);
    const left = x + (width - 896 * scale) / 2;
    const top = y + (height - 722 * scale) / 2;
    return <G transform={`translate(${left} ${top}) scale(${scale})`} fill={color} opacity={opacity}>
        <Path d="M162 0h70v70h-70Z M308 0h70v70h-70Z M84 70h364v60H84Z M84 130h70v70H84Z M232 130h70v70h-70Z M378 130h70v70h-70Z M0 200h532v52H0Z M0 252h70v70H0Z M154 252h70v70h-70Z M308 252h70v70h-70Z M462 252h70v70h-70Z M532 0h364v722H0V376h70v276h756V70H532Z"/>
    </G>;
}
