import {useEffect,useState} from 'react'
import {apiGet} from '../../../lib/api'

type KitLinks={
  profile_id:string
  principal:string
  banks:string
  reviews:string
}

export function useKitSectionLinks(profileId:string,enabled=true){
  const [result,setResult]=useState<{
    profileId:string
    links:KitLinks|null
  }|null>(null)

  useEffect(()=>{
    let active=true
    setResult(null)

    if(!enabled || !profileId) return

    apiGet('/me/artifacts/kit-links?profile_id='+encodeURIComponent(profileId))
      .then((response:any)=>{
        const data=response?.data
        if(active && response?.ok &&
           data?.profile_id===profileId &&
           typeof data.banks==='string' &&
           typeof data.reviews==='string'){
          setResult({profileId,links:data})
        }
      })
      .catch(()=>{})

    return ()=>{active=false}
  },[profileId,enabled])

  return enabled && result?.profileId===profileId
    ? result.links : null
}
