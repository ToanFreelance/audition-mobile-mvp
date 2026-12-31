import type {ReactNode} from "react";
import RoomDepartureLoadingProvider from "../../components/entry/RoomDepartureLoadingProvider";
export default function RoomsLayout({children}:{children:ReactNode}){
  return <RoomDepartureLoadingProvider>{children}</RoomDepartureLoadingProvider>;
}
